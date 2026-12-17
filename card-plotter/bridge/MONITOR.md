# Print monitor

Read-only: it reads the printer's reports and the camera, and never sends the printer anything. Slow work (camera,
Claude, Telegram) runs on one background thread, and a scheduled check is skipped if the previous one is still running.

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

## Environment

| Variable | Default | Meaning |
|---|---|---|
| `MONITOR` | off | Set to `1` to run the monitor inside `run`. |
| `CLAUDE_CODE_OAUTH_TOKEN` | none | Long-lived token from `claude setup-token`. |
| `CLAUDE_BIN` | `claude` | Path to the Claude Code CLI. |
| `VISION_FAST` | `haiku` | Model for the frequent check. |
| `VISION_STRONG` | `sonnet` | Model for confirmations and double checks. |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | none | Without them alerts are only logged. |
| `FAST_EVERY_MIN` | 5 | Minutes between fast checks. |
| `STRONG_EVERY_MIN` | 30 | Minutes between double checks. |
| `STALL_MIN` | 20 | Minutes without progress before a stall alert. |
| `NOTIFY_START` | off | Message when a print starts. |
| `SKIP_VISION_PREFIX` | `card` | Names starting with this skip camera checks. Empty disables the skip. |
| `MONITOR_DIR` | `~/.cache/cardbridge` | Where `latest.jpg` is kept. |

## Printer report fields used

`gcode_state`, `layer_num`, `total_layer_num`, `mc_percent`, `subtask_name`, `gcode_file`, `print_error`, and `hms`
(a list of `{attr, code}` numbers).
