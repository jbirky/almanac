import { askRunning } from './control.js';
import { openReplica } from './replica.js';

// This machine's copy, for one piece of work at a time: what `almanac add` and the rest do from
// the shell, and what the MCP server does for each tool call. Only one process writes to the copy
// at a time (replica.js), and a running TUI holds it for as long as it's open, so the work is
// handed to that TUI when there is one.

// Why the copy couldn't be used, said as the user should read it.
export class CopyError extends Error {}

// Runs `here(replica)` against this machine's copy: in this process when no TUI is running
// (taking the copy's lock for the while), else `request` is sent to the TUI's, over its socket,
// and its answer comes back.
export async function withCopy(paths, server, request, here) {
  for (let tries = 0; ; tries++) {
    const replica = openReplica({ paths, server, requireLock: true });
    if (replica) {
      try {
        return await here(replica);
      } finally {
        replica.close();
      }
    }
    try {
      return await askRunning(paths.socket, request);
    } catch (err) {
      // Another command has the copy for a moment, or a TUI is just starting.
      if (!['ENOENT', 'ECONNREFUSED'].includes(err.code)) throw new CopyError(err.message);
      if (tries >= 50) throw new CopyError('Almanac’s copy is busy in another process. Try again in a moment.');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

// Runs `read(queries)` against this machine's copy, as it is on the server where it can be:
// with the copy to itself, it syncs first, for at most `syncMs`; while another process (a TUI)
// has it, it reads it as that process last left it, which syncs on its own.
export async function readCopy(paths, server, read, { syncMs = 4000 } = {}) {
  let replica;
  try {
    replica = openReplica({ paths, server });
  } catch (err) {
    throw new CopyError(err.message);
  }
  try {
    if (!replica.status.readOnly && server) {
      let timer;
      await Promise.race([replica.sync(), new Promise((resolve) => (timer = setTimeout(resolve, syncMs)))]);
      clearTimeout(timer);
    }
    return await read(replica.queries, replica.status);
  } finally {
    replica.close();
  }
}
