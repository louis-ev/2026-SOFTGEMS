const path = require("path"),
  fs = require("fs-extra");

const utils = require("./utils"),
  dev = require("./dev-log");

module.exports = (function () {
  const META_ARCHIVE_FILENAME = "meta_archive.jsonl";

  // Keys that are server-generated or binary and carry no meaningful edit
  // history — always excluded from the log.
  const EXCLUDED_KEYS = new Set([
    "$path",
    "$date_created",
    "$date_modified",
    "$cover",
    "$files",
    "$preview",
    "$archives",
    "$infos",
  ]);

  // Keys whose value must never be stored — presence in the log is enough:
  // $password, and the instance's general_password / signup_password (as in
  // adc-core 0.2.14).
  const isSensitive = (key) => /password/i.test(key);

  // Entries written before general_password / signup_password were masked may
  // hold them in clear: never return them.
  function _withoutSensitive(entry) {
    if (!entry || typeof entry !== "object") return entry;
    if (isSensitive(entry.field) && entry.value != null)
      return { ...entry, value: null };
    if (entry.fields && typeof entry.fields === "object") {
      const fields = { ...entry.fields };
      for (const key of Object.keys(fields))
        if (isSensitive(key) && fields[key] != null) fields[key] = null;
      return { ...entry, fields };
    }
    return entry;
  }

  const API = {
    META_ARCHIVE_FILENAME,

    // Called once at folder creation. Snapshots all user-editable fields so
    // history is complete from day one.
    appendCreated: async ({ path_to_folder, meta, author_path }) => {
      dev.logfunction({ path_to_folder });

      const fields = {};
      for (const [key, value] of Object.entries(meta || {})) {
        if (EXCLUDED_KEYS.has(key)) continue;
        fields[key] = isSensitive(key) ? null : value;
      }
      if (Object.keys(fields).length === 0) return;

      await _appendLine(path_to_folder, {
        ts: new Date().toISOString(),
        event: "created",
        fields,
        author: author_path || "",
      });
    },

    // Called on every meta update. One user-editable field stays a single
    // `{ field, value }` line. Several fields in the same PATCH are stored as
    // one `{ fields }` line so modifications history shows a single event.
    appendUpdated: async ({ path_to_folder, data, author_path }) => {
      dev.logfunction({ path_to_folder });

      const fields = {};
      for (const [key, value] of Object.entries(data || {})) {
        if (EXCLUDED_KEYS.has(key)) continue;
        fields[key] = isSensitive(key) ? null : value;
      }
      const keys = Object.keys(fields);
      if (keys.length === 0) return;

      const ts = new Date().toISOString();
      const author = author_path || "";

      if (keys.length === 1) {
        const field = keys[0];
        await _appendLine(path_to_folder, {
          ts,
          event: "updated",
          field,
          value: fields[field],
          author,
        });
        return;
      }

      await _appendLine(path_to_folder, {
        ts,
        event: "updated",
        fields,
        author,
      });
    },

    // Returns all entries in chronological order (oldest first).
    getEntries: async ({ path_to_folder }) => {
      dev.logfunction({ path_to_folder });

      const full_path = _getFullPath(path_to_folder);
      try {
        const content = await fs.readFile(full_path, "utf8");
        return content
          .split("\n")
          .filter(Boolean)
          .map((line) => {
            try {
              return _withoutSensitive(JSON.parse(line));
            } catch {
              return null;
            }
          })
          .filter(Boolean);
      } catch {
        return [];
      }
    },

    // Used after folder copy so the destination does not keep the source log.
    clearEntries: async ({ path_to_folder }) => {
      dev.logfunction({ path_to_folder });
      const full_path = _getFullPath(path_to_folder);
      try {
        await fs.remove(full_path);
      } catch (err) {
        if (err?.code !== "ENOENT") throw err;
      }
    },
  };

  function _getFullPath(path_to_folder) {
    return utils.getPathToUserContent(path_to_folder, META_ARCHIVE_FILENAME);
  }

  async function _appendLine(path_to_folder, entry) {
    const full_path = _getFullPath(path_to_folder);
    await fs.ensureDir(path.dirname(full_path));
    await fs.appendFile(full_path, JSON.stringify(entry) + "\n", "utf8");
  }

  return API;
})();
