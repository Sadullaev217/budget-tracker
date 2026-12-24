// Keeps the in-memory state, this device's saved copy and the cloud copy in step.
// No DOM, network or storage access of its own: app.js passes those in, which also
// lets the tests run it against a fake cloud.
//
// Each device remembers `base`, the last copy it and the cloud agreed on, and `rev`,
// that copy's timestamp. A write only goes through while the cloud is still at `rev`.
// Otherwise another device saved first, and the two sets of changes are merged.

// Postgres returns JSON keys in its own order, so compare with the keys sorted.
function stableJson(value){
  return JSON.stringify(value, (key, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort((a, b) => a[0] < b[0] ? -1 : 1))
    : v);
}
function sameData(a, b){ return stableJson(a) === stableJson(b); }
function cloneData(value){ return JSON.parse(JSON.stringify(value)); }

// Three-way choice: whichever side changed since base wins. `both` decides when
// the two sides changed differently. undefined means "not there".
function mergeValue(base, local, remote, both){
  if(sameData(local, remote) || sameData(remote, base)) return local;
  if(sameData(local, base)) return remote;
  return both ? both() : local;
}

// Items matched by id. An item edited on one side and deleted on the other is kept.
function mergeById(base = [], local = [], remote = [], mergeItem){
  const byId = list => new Map(list.map(x => [x.id, x]));
  const b = byId(base), l = byId(local), r = byId(remote);
  const ids = list => list.map(x => x.id);
  const localReordered = !sameData(ids(local), ids(base));
  const order = new Set(localReordered ? [...l.keys(), ...r.keys()] : [...r.keys(), ...l.keys()]);
  return Array.from(order, id => mergeValue(b.get(id), l.get(id), r.get(id), () => {
    if(!l.has(id)) return r.get(id);
    if(!r.has(id) || !mergeItem) return l.get(id);
    return mergeItem(b.get(id), l.get(id), r.get(id));
  })).filter(Boolean);
}

function mergeObject(base, local, remote, mergers = {}){
  const b = base || {}, l = local || {}, r = remote || {};
  const out = {};
  new Set([...Object.keys(r), ...Object.keys(l)]).forEach(key => {
    const value = mergeValue(b[key], l[key], r[key], mergers[key] && (() => mergers[key](b[key], l[key], r[key])));
    if(value !== undefined) out[key] = value;
  });
  return out;
}

// Lists of plain values (custom categories, accounts, templates): additions and
// removals from both sides apply.
function mergeSet(base = [], local = [], remote = []){
  const keys = list => new Set(list.map(stableJson));
  const b = keys(base), l = keys(local), r = keys(remote);
  return [
    ...local.filter(x => r.has(stableJson(x)) || !b.has(stableJson(x))),
    ...remote.filter(x => !l.has(stableJson(x)) && !b.has(stableJson(x)))
  ];
}

// Money added to one goal on two devices adds up.
function mergeGoal(base, local, remote){
  if(!base) return local;
  return mergeObject(base, local, remote, {
    saved: (b, l, r) => Math.max(0, l + r - b),
    contributions: (b = [], l = [], r = []) => [...l, ...r.slice(b.length)]
  });
}

function mergeStates(base, local, remote){
  const merged = mergeObject(base, local, remote, {
    transactions: mergeById,
    recurring: mergeById,
    trash: mergeById,
    transfers: mergeById,
    goals: (b, l, r) => mergeById(b, l, r, mergeGoal),
    recurringGenerated: mergeObject,
    settings: (b, l, r) => mergeObject(b, l, r, {
      budgets: mergeObject,
      accountStarts: mergeObject,
      customExpenseCats: mergeSet,
      customIncomeCats: mergeSet,
      accounts: mergeSet,
      templates: mergeSet
    })
  });
  const live = new Set((merged.transactions || []).map(t => t.id));
  if(merged.trash) merged.trash = merged.trash.filter(t => !live.has(t.id));
  return merged;
}

// Copies saved by app versions before sync.js have no base. Treat the copy itself as the
// base, minus entries the cloud has never seen: those were added offline and are kept.
function baseForOldCopy(local, remote){
  const known = new Set([...(remote.transactions || []), ...(remote.trash || [])].map(t => t.id));
  return { ...local, transactions: (local.transactions || []).filter(t => known.has(t.id)), recurringGenerated: {} };
}

// cloud.read(id)             -> { data, rev } or null when the user has no row; throws on failure
// cloud.write(id, data, rev) -> the new rev, or null if the cloud is no longer at rev; throws on failure
// store.read(id)             -> the last copy given to store.write, or null
// store.write(id, copy)      -> false if it could not be saved
// onStatus receives 'syncing', 'synced', 'offline' (saved here only) or 'unsaved'.
function createSync({ cloud, store, normalize, getState, setState, onStatus, onRemoteChange, retryLater }){
  const MAX_CONFLICTS = 5;
  let userId = null, session = 0;
  let base = null, rev = null;
  let old = null;         // copy from an older app version, until the cloud has been read
  let sent = null;        // snapshot whose upload has not been confirmed
  let pull = false;       // read the cloud before writing
  let stored = true;
  let busy = false, current = Promise.resolve();

  function persist(){ stored = store.write(userId, { state: getState(), base, rev, old, sent }) !== false; }
  // The app edits its state in place, so it must never share objects with base.
  function replaceState(next){ setState(cloneData(next)); }
  function reportOffline(){
    onStatus(stored ? 'offline' : 'unsaved');
    retryLater(() => flush());
  }

  // Folds the cloud copy into the state. Returns whether the state changed.
  function takeIn(row){
    const remote = normalize(row.data);
    const local = getState();
    // An upload can succeed even though its reply was lost. Then the cloud copy is our own.
    if(sent && sameData(remote, sent)) base = sent;
    const merged = mergeStates(base || (old ? baseForOldCopy(old, remote) : {}), local, remote);
    base = remote;
    old = null;
    rev = row.rev;
    sent = null;
    if(sameData(merged, local)) return false;
    replaceState(merged);
    return true;
  }

  // Loads a user. Resolves to false if there is neither a cloud nor a saved copy to
  // show; nothing is saved in that case, so an empty state can't replace real data.
  async function open(id){
    const mine = ++session;
    userId = null;
    base = rev = old = sent = null;
    pull = false;
    let row = null, failed = false;
    try{ row = await cloud.read(id); }catch(e){ failed = true; }
    if(mine !== session) return false;
    const saved = store.read(id);
    if(failed && !saved) return false;
    userId = id;
    replaceState(normalize(saved ? saved.state : {}));
    if(saved && saved.base){ base = normalize(saved.base); rev = saved.rev; sent = saved.sent || null; }
    else if(saved) old = normalize(saved.old || saved.state);
    if(failed){
      pull = true;
      reportOffline();
      return true;
    }
    if(row) takeIn(row);
    else base = rev = null;
    persist();
    return true;
  }

  function close(){ session++; userId = null; }

  async function run(){
    const mine = session, id = userId;
    const gone = () => mine !== session;
    let conflicts = 0;
    busy = true;
    try{
      while(pull || !base || !sameData(getState(), base)){
        onStatus('syncing');
        if(pull){
          const row = await cloud.read(id);
          if(gone()) return;
          pull = false;
          if(!row) base = rev = null;
          else if(row.rev !== rev || !base){
            const changed = takeIn(row);
            persist();
            if(changed) onRemoteChange();
          }
          continue;
        }
        const snapshot = cloneData(getState());
        sent = snapshot;
        persist();
        const newRev = await cloud.write(id, snapshot, rev);
        if(gone()) return;
        if(newRev === null){
          if(++conflicts > MAX_CONFLICTS) throw new Error('Too many conflicting saves');
          pull = true;
          continue;
        }
        base = snapshot;
        rev = newRev;
        sent = null;
        persist();
      }
      onStatus('synced');
    }catch(e){
      if(gone()) return;
      if(sent) pull = true;
      reportOffline();
    }finally{
      busy = false;
      if(gone() && userId) flush();
    }
  }

  // Uploads whatever changed. With checkCloud, also picks up changes from other devices.
  function flush(checkCloud = false){
    if(!userId) return Promise.resolve();
    if(checkCloud) pull = true;
    if(!busy) current = run();
    return current;
  }

  function save(){
    if(!userId) return Promise.resolve();
    persist();
    return flush();
  }

  return { open, close, save, flush };
}

if(typeof module !== 'undefined' && module.exports){
  module.exports = { sameData, mergeStates, baseForOldCopy, createSync };
}
