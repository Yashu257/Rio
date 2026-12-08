# RIO — Backup & Recovery (as built, 2026-11-19)

## What exists
- **Data backup**: POST /api/backup (owner-auth) writes
  `backups/data-backup-<timestamp>.tar.gz` containing the whole
  `backend/data/` directory (tasks, memory, projects, audit, safety,
  companions, provider stats, email/WhatsApp records, webhook dedupe sets).
  Verified 2026-11-19: a fresh backup's memory.json is byte-identical
  (sha256) to the live file, and all 11 JSON files in the archive parse.
- **Project snapshot**: `backups/project-snapshot-2026-11-19-final.tar.gz`
  (code + docs + config templates; toolchains and the 1.8 GB model cache
  excluded — those are re-downloadable, see INSTALLATION_GUIDE.md).
- **Scheduled backups**: template in `deploy/` (cron/systemd examples in
  PRODUCTION_DEPLOYMENT.md).

## Restore procedure
1. Stop RIO (`bash stop-rio.sh`).
2. Move `backend/data/` aside (do not delete it until the restore checks out).
3. Extract the chosen backup into `backend/data/`.
4. Start RIO (`bash start-rio.sh`) and check: GET /api/health,
   memory recall of a known item, GET /api/knowledge/status counts.
5. Tasks that were Running when the backup was taken come back as
   **Interrupted** at startup and are never auto-resumed (fail-closed,
   Phase 2.2.2) — re-issue anything still needed.
6. If the emergency-stop latch was engaged in the backup, it stays engaged
   after restore until an explicit owner resume. That is by design.

## Recovery behaviours built in
- Backend restart: persisted tasks are swept (Running -> Interrupted),
  the safety latch is re-read from disk and re-notified to the agent.
- Agent restart: the halt latch file is honoured before any tool runs;
  the backend re-syncs safety state to the agent at startup.
- Voice service restart: model reloads from the local cache; queued work
  is not persisted (in-flight generations are lost and reported as failed
  to their callers, never as successes).
- Audit log: sha256 hash-chained (16-hex truncated links); verification
  method and the latest result (236 hashed entries, 0 mismatches;
  53 pre-chain legacy entries from the MVP era carry no hash) are recorded
  in TEST_REPORT.md.

## Not covered
Backups are local files. There is no off-site copy, and backup archives are
not encrypted at rest unless the disk is. For the Windows deployment, copy
`backups/` to Karna's own cloud/ external drive on a schedule he controls.
