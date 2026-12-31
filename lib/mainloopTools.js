const  GLib = imports.gi.GLib;
const Extension = imports.ui.extension;

// Drop completed sources immediately. Periodic saves schedule a fresh timer
// each time and would otherwise keep every expired ID until panel removal.
var _sourceIds = [];

function trackTimeout(schedule, delay, callback) {
    const id = schedule(GLib.PRIORITY_DEFAULT, delay, () => {
        let repeat = false;
        try {
            repeat = Boolean(callback());
            return repeat;
        } finally {
            if (!repeat) forgetSource(id);
        }
    });
    if (id) _sourceIds.push(id);
    return id;
}

function forgetSource(id) {
    const index = _sourceIds.indexOf(id);
    if (index !== -1) _sourceIds.splice(index, 1);
}

function timeout_add_seconds(seconds, callback) {
    return trackTimeout(GLib.timeout_add_seconds, seconds, callback);
}

function timeout_add(ms, callback) {
    return trackTimeout(GLib.timeout_add, ms, callback);
}

/**
 * setTimeout:
 * @callback (function): Function to call at the end of the timeout.
 * @ms (number): Milliseconds until the timeout expires.
 *
 * Convenience wrapper for a Mainloop.timeout_add loop that
 * returns false.
 *
 * Returns (number): The ID of the loop.
 */
function setTimeout(callback, ms, ...args) {
    return timeout_add(ms, () => {
        callback(...args);
        return false;
    });
}

/**
 * clearTimeout:
 * @id (number): The ID of the loop to remove.
 *
 * Convenience wrapper for Mainloop.source_remove.
 */
function clearTimeout(id) {
    if (id) {
      source_remove(id);
    }
}


/**
 * setInterval:
 * @callback (function): Function to call on every interval.
 * @ms (number): Milliseconds between invocations.
 *
 * Convenience wrapper for a Mainloop.timeout_add loop that
 * returns true.
 *
 * Returns (number): The ID of the loop.
 */
function setInterval(callback, ms) {
    let args = [];
    if (arguments.length > 2) {
        args = args.slice.call(arguments, 2);
    }

    let id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        callback.call(null, ...args);
        return true; // Repeat
    });

    if (id && (_sourceIds.indexOf(id) === -1)) _sourceIds.push(id);

    return id;
}

/**
 * clearInterval:
 * @id (number): The ID of the loop to remove.
 *
 * Convenience wrapper for Mainloop.source_remove.
 */
function clearInterval(id) {
    if (id) {
      source_remove(id);
    }
};

/**
 * source_exists
 *
 * @id (number, or null)
 *
 * Checks if @id is well the ID of a loop.
 *
 */
function source_exists(id) {
  let _id = id;
  if (!_id) return false;
  return (GLib.MainContext.default().find_source_by_id(_id) != null);
}

/**
 * source_remove
 *
 * @id (number): The ID of the loop to stop.
 * @remove_from_sourceIds (boolean): *true* (by default) when we want to
 * remove @id from _sourceIds. May be *false* for internal functionning.
 *
 * Convenience wrapper for a Mainloop.source_remove(id) that returns a
 * boolean.
 */
function source_remove(id, remove_from_sourceIds=true) {
  if (source_exists(id)) {
    GLib.source_remove(id);
    if (remove_from_sourceIds) {
      forgetSource(id);
    }
    return true;
  }
  return false;
}

/**
 * remove_all_sources
 *
 * Execute it when removing the spice.
 * Tries to delete all remaining sources, in order to remove all loops.
 */
function remove_all_sources() {
  while (_sourceIds.length > 0) {
    let id = _sourceIds.pop();
    source_remove(id, false);
  }
}

if (!Extension.getCurrentExtension) module.exports = {
  _sourceIds,
  timeout_add_seconds,
  timeout_add,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  source_exists,
  source_remove,
  remove_all_sources
}
