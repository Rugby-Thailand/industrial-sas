# How-to videos

Silent Thai videos, one per module, that show staff each daily task. Scripts
record the real app with made-up data, so a changed screen only needs a new
recording. The MP4s stay out of git.

Needs a Mac (for the Sukhumvit Set font), `ffmpeg`, and a
[worktree](../../AGENTS.md#new-worktrees) with `pnpm dev` running.

```sh
pnpm dev:seed --hr     # once: base local data
pnpm how-to:serve      # own terminal: production build, so no compile pauses
pnpm how-to:data       # once: Thai box-factory data
pnpm how-to:videos     # everything, or: scan   goods/move   hr/leave
```

Videos land in `output/how-to/<module>.mp4`. Run at most two recordings at once:
the local database times out beyond that. If the data command waits too long on
`pnpm dev`, set `DEMO_APP_URL` to the address `how-to:serve` prints.

## Change a video

- Each task is a short scene in
  [`scripts/how-to/modules`](../../scripts/how-to/modules). Edit it, then record
  only that task; its module is joined again.
- Captions read button names from `messages/th`, so they match the screen. A
  recording stops with `error.png` when a button is missing.
- `--film-only` redraws captions on saved frames without the app.

## Things to know

- `hr/clock` works once a day per database, before the test user has clocked in.
  It shows 07:56 and 17:04 whatever the time of recording.
- `prepare` in a scene writes to the local database only. The sign-in helper
  refuses any deployment that is not local.
