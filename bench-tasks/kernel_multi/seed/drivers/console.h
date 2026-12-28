#pragma once
// Konsolentreiber: formatierte Ausgabe mit Tick-Stempel; zaehlt Zeilen. Braucht die HAL fuer den Tick.
#include <cstdio>
#include <cstdarg>
#include "kernel/types.h"
#include "hal/hal.h"

namespace drivers {

class Console {
 public:
  kernel::Status init(hal::Hal& h) {
    if (!h.initialized()) return kernel::Status::InvalidArg;
    hal_ = &h;
    std::printf("[console] ready\n");
    return kernel::Status::Ok;
  }

  // Schreibt "[t=<tick>] <text>" und zaehlt die Zeile.
  void log(const char* fmt, ...) {
    std::printf("[t=%u] ", hal_ ? hal_->ticks() : 0u);
    va_list ap;
    va_start(ap, fmt);
    std::vprintf(fmt, ap);
    va_end(ap);
    std::printf("\n");
    ++lines_;
  }

  std::uint32_t lines() const { return lines_; }

 private:
  hal::Hal* hal_ = nullptr;
  std::uint32_t lines_ = 0;
};

}  // namespace drivers
