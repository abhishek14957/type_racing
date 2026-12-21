# TypeRace Specification

- Stack: React/Vite and Node.js/Express/Socket.io
- P0 identity: RACER, GUEST, ADMIN
- Room states: WAITING -> COUNTDOWN -> RUNNING -> FINISHED -> WAITING
- Public rooms contain at most 8 racers and begin after 10 seconds or when full
- Private rooms use a six-character code and host controls
- Races send text only through `race:start`
- Clients batch character and Backspace events every 200 ms
- Server replays input, computes gross/net WPM, accuracy, and finish time
- Anti-cheat: speed ceiling, low variance, paste, blur, first-key, and batch gap signals
- Progress is server-derived and broadcast at 10 Hz
