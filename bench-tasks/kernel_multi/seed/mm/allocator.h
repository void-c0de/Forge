#pragma once
// Speicherverwaltung: Bump-Allocator ueber dem RAM aus hal::BoardInfo (1 KiB Seiten).
#include <cstdio>
#include "kernel/types.h"
#include "hal/hal.h"

namespace mm {

constexpr std::uint32_t kPageBytes = 1024;

struct Region {
  kernel::PhysAddr base;
  std::uint32_t pages;
};

class Allocator {
 public:
  // Braucht eine initialisierte HAL (RAM-Groesse). Liefert InvalidArg, wenn die HAL noch nicht laeuft.
  kernel::Status init(const hal::Hal& h) {
    if (!h.initialized()) return kernel::Status::InvalidArg;
    totalPages_ = h.board().ramKiB;  // 1 Seite = 1 KiB
    usedPages_ = 0;
    std::printf("[mm] pages=%u\n", totalPages_);
    return kernel::Status::Ok;
  }

  // Reserviert `pages` Seiten; bei Erfolg steht die Region in `out`.
  kernel::Status alloc(std::uint32_t pages, Region& out) {
    if (pages == 0) return kernel::Status::InvalidArg;
    if (usedPages_ + pages > totalPages_) return kernel::Status::NoMemory;
    out.base = usedPages_ * kPageBytes;
    out.pages = pages;
    usedPages_ += pages;
    return kernel::Status::Ok;
  }

  std::uint32_t freePages() const { return totalPages_ - usedPages_; }
  std::uint32_t usedPages() const { return usedPages_; }

 private:
  std::uint32_t totalPages_ = 0;
  std::uint32_t usedPages_ = 0;
};

}  // namespace mm
