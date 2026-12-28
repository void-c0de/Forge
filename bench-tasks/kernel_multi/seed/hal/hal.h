#pragma once
// Hardware-Abstraktion: Timer, Interrupt-Sperre, Boot-Protokoll.
#include <cstdio>
#include "kernel/types.h"

namespace hal {

struct BoardInfo {
  const char* name;
  std::uint32_t ramKiB;
  std::uint32_t cpuMHz;
};

class Hal {
 public:
  // Muss als ERSTES im Boot aufgerufen werden. Liefert false, wenn bereits initialisiert.
  bool init(const BoardInfo& board) {
    if (inited_) return false;
    board_ = board;
    inited_ = true;
    std::printf("[hal] board=%s ram=%uKiB cpu=%uMHz\n", board.name, board.ramKiB, board.cpuMHz);
    return true;
  }
  bool initialized() const { return inited_; }
  const BoardInfo& board() const { return board_; }

  // Simulierter Timer: jeder Aufruf ist ein Tick.
  kernel::Tick tick() { return ++ticks_; }
  kernel::Tick ticks() const { return ticks_; }

  // Kritischer Abschnitt (Interrupts sperren). Verschachtelbar.
  void irqDisable() { ++irqDepth_; }
  void irqEnable() { if (irqDepth_ > 0) --irqDepth_; }
  bool irqEnabled() const { return irqDepth_ == 0; }

 private:
  bool inited_ = false;
  BoardInfo board_{"?", 0, 0};
  kernel::Tick ticks_ = 0;
  int irqDepth_ = 0;
};

// RAII-Hilfe fuer kritische Abschnitte. Benutzung: { hal::IrqGuard g(hal); ... }
class IrqGuard {
 public:
  explicit IrqGuard(Hal& h) : hal_(h) { hal_.irqDisable(); }
  ~IrqGuard() { hal_.irqEnable(); }
  IrqGuard(const IrqGuard&) = delete;
  IrqGuard& operator=(const IrqGuard&) = delete;

 private:
  Hal& hal_;
};

}  // namespace hal
