#pragma once
// Grundtypen des Mini-Kernels. Alle Schichten bauen hierauf auf.
#include <cstdint>
#include <cstddef>

namespace kernel {

using PhysAddr = std::uint32_t;
using TaskId = std::uint16_t;
using Tick = std::uint32_t;

enum class Status : std::uint8_t { Ok = 0, NoMemory = 1, InvalidArg = 2, Busy = 3, NotFound = 4 };

inline const char* statusName(Status s) {
  switch (s) {
    case Status::Ok: return "OK";
    case Status::NoMemory: return "NO_MEMORY";
    case Status::InvalidArg: return "INVALID_ARG";
    case Status::Busy: return "BUSY";
    case Status::NotFound: return "NOT_FOUND";
  }
  return "?";
}

// Jede Schicht meldet sich beim Start mit ihrem Namen; main.cpp muss die Reihenfolge einhalten:
// HAL -> Speicher -> Scheduler -> IPC -> Treiber.
constexpr int kBootOrderHal = 1;
constexpr int kBootOrderMemory = 2;
constexpr int kBootOrderScheduler = 3;
constexpr int kBootOrderIpc = 4;
constexpr int kBootOrderDrivers = 5;

}  // namespace kernel
