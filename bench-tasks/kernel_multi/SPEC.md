# Aufgabe: Mini-Kernel – main.cpp über alle Schichten

Im Projektordner liegen fertige Header (NICHT ändern):

- `kernel/types.h` – Status, TaskId, Tick, Boot-Reihenfolge
- `hal/hal.h` – `hal::Hal` (init, tick, IrqGuard)
- `mm/allocator.h` – `mm::Allocator` (init braucht HAL, alloc in Seiten)
- `sched/scheduler.h` – `sched::Scheduler` (init braucht HAL + Allocator, spawn, runUntilIdle)
- `ipc/channel.h` – `ipc::Channel<N>` (send/recv), `ipc::announce()`
- `drivers/console.h` – `drivers::Console` (init braucht HAL, log mit Tick-Stempel)

Schreibe **`main.cpp`** (einzige neue Datei), das alle Schichten korrekt zusammensteckt. Build: `g++ -std=c++17 -Wall -Wextra -I. main.cpp -o kernel_sim`
(verify macht genau das und führt das Programm aus; Exit-Code 0 = grün).

Ablauf in `main()`:
1. HAL: `hal::Hal` mit `hal::BoardInfo{"forge-sim", 256, 48}` initialisieren.
2. Speicher: `mm::Allocator::init(hal)`; dann eine Region mit 16 Seiten reservieren (Heap) und `[main] heap base=0x%05x pages=%u` ausgeben.
3. Scheduler: `sched::Scheduler::init(hal, mm)`.
4. IPC: `ipc::announce()`; ein `ipc::Channel<4>`.
5. Treiber: `drivers::Console::init(hal)`.
6. Drei Tasks anlegen (Namen exakt): `producer`, `consumer`, `watchdog`.
   - `producer`: sendet bei jedem Aufruf eine Message (from = eigene Id, payload = Tick) in den Kanal; nach 5 gesendeten Nachrichten beendet er sich (liefert false).
   - `consumer`: holt bei jedem Aufruf ALLE Nachrichten aus dem Kanal und loggt jede über die Konsole als `recv from=%u payload=%u`; er beendet sich, sobald der producer tot ist UND der Kanal leer ist.
   - `watchdog`: loggt bei jedem 3. Aufruf `watchdog alive`; beendet sich, sobald producer und consumer tot sind.
   (Ob ein Task tot ist, prüfst du über `scheduler.find(id)->alive`.)
7. `runUntilIdle(50)` aufrufen und am Ende ausgeben:
   `[main] ticks=%u lines=%u sent=%u free=%u` (verbrauchte Ticks, Konsolenzeilen, `channel.totalSent()`, `mm.freePages()`).
8. Jeder `kernel::Status` ungleich `Ok` ist ein Fehler: `[main] FEHLER <schritt>: <statusName>` ausgeben und mit Exit-Code 1 beenden.
9. Exit-Code 0, wenn alle drei Tasks beendet sind und genau 5 Nachrichten empfangen wurden; sonst 2.

Reihenfolge der Boot-Ausgaben muss sein: `[hal]`, `[mm]`, `[main] heap`, `[sched] ready`, `[ipc] ready`, `[console] ready`, danach die spawn-Zeilen.
