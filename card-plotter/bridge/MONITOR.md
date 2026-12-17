# Print monitor

Read-only: it reads the printer's reports and the camera, and never sends the printer anything. Slow work (camera,
Claude, Telegram sends) runs on one background thread, and a scheduled check is skipped if the previous one is still running.

Commands: `python -m cardbridge watch` (monitor only), `MONITOR=1 python -m cardbridge run` (inside the bridge, sharing
its printer connection), `snap [out.jpg]` (one camera frame), `check-frame [image]` (fast model verdict).

## Behaviour

| Event | What happens |
|---|---|
| Print starts | Message only if `NOTIFY_START=1`. |
| Print finishes, fails, pauses | Message with a photo. Failed and paused include the printer error and HMS codes if present. A pause also triggers a Sonnet check. |
| New HMS code while printing | Alert with the code (like `0300_0100_0001_0007`) and a Sonnet check of a fresh frame. |
| No progress for `STALL_MIN` minutes | One alert and a Sonnet check. Progress means `layer_num` or `mc_percent` changed. |
| Every `FAST_EVERY_MIN` while running | Fast model on a frame. On "problem" (or "unclear" twice in a row), Sonnet checks a fresh frame. Alert only if Sonnet says problem. |
| Every `STRONG_EVERY_MIN` while running | Sonnet check. Alert only on problem. |
| Same problem again | Not re-alerted for 30 minutes. Reset on a new print. |
| Job name starts with `SKIP_VISION_PREFIX` | No camera checks; lifecycle messages stay. |
| 3 failed checks in a row | One "vision checks failing" message, then "vision checks recovered" when it works again. |

## Telegram listener (optional)

Set `TELEGRAM_POLL=1` (with `MONITOR=1` for `run`, or use `watch`) and the bridge also listens to the bot, on its own
thread. Only one process may poll a bot token, so use a bot nothing else listens to; without `TELEGRAM_POLL` the bot is
send only. Updates from any chat other than `TELEGRAM_CHAT_ID` are ignored. It registers the commands with Telegram
on start.

| Command | Reply |
|---|---|
| `/snap` | A fresh camera photo with the printer state as the caption (`RUNNING 42%, layer 120/300, ~35 min left`, or `IDLE`). If the camera fails, the error text. |
| `/check` | A fresh photo checked by the strong model, with its verdict. |
| `/status` | The printer state as text. |
| `/help` | The list. |

Commands run on the monitor's worker thread, so a `/check` waits behind a check already running.

### Learning from your answers

Every "Possible print problem" alert is a photo with **Real problem** and **False alarm** buttons. A tap marks the
alert, drops the buttons and appends the verdict to the caption. Reply to the alert photo with text to add a note
(notes attach to alert photos only). Under `MONITOR_DIR`:

- `feedback/<id>.jpg` and `feedback/log.jsonl`: each alert's frame, and a record with the model's reason, your label and note.
- `lessons.md`: after each label or note the strong model rewrites this (at most 15 short bullets, under 2000
  characters) from your last 30 labeled alerts, focusing on false alarms you corrected. If the rewrite fails the old
  file stays. Delete it to start over.
- `telegram_offset`: where the listener left off.

Both the fast and strong checks get `lessons.md` in their prompt. The strong check also gets up to 3 recent labeled
frames to compare against.

## Environment

| Variable | Default | Meaning |
|---|---|---|
| `MONITOR` | off | Set to `1` to run the monitor inside `run`. |
| `CLAUDE_CODE_OAUTH_TOKEN` | none | Long-lived token from `claude setup-token`. |
| `CLAUDE_BIN` | `claude` | Path to the Claude Code CLI. |
| `VISION_FAST` | `haiku` | Model for the frequent check. |
| `VISION_STRONG` | `sonnet` | Model for confirmations and double checks. |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | none | Without them alerts are only logged. |
| `TELEGRAM_POLL` | off | Set to `1` to listen for commands and feedback taps (one poller per bot). |
| `FAST_EVERY_MIN` | 5 | Minutes between fast checks. |
| `STRONG_EVERY_MIN` | 30 | Minutes between double checks. |
| `STALL_MIN` | 20 | Minutes without progress before a stall alert. |
| `NOTIFY_START` | off | Message when a print starts. |
| `SKIP_VISION_PREFIX` | `card` | Names starting with this skip camera checks. Empty disables the skip. |
| `MONITOR_DIR` | `~/.cache/cardbridge` | Where `latest.jpg`, `feedback/`, `lessons.md` and `telegram_offset` are kept. |

## Printer report fields used

`gcode_state`, `layer_num`, `total_layer_num`, `mc_percent`, `subtask_name`, `gcode_file`, `print_error`, and `hms`
(a list of `{attr, code}` numbers).
