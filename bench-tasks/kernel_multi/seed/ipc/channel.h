#pragma once
// IPC: Ringpuffer-Kanal mit fester Kapazitaet zwischen zwei Tasks.
#include <cstdio>
#include "kernel/types.h"

namespace ipc {

struct Message {
  kernel::TaskId from = 0;
  std::uint32_t payload = 0;
};

template <int Capacity>
class Channel {
 public:
  static_assert(Capacity > 0 && Capacity <= 64, "Capacity 1..64");

  // Busy, wenn der Kanal voll ist.
  kernel::Status send(const Message& m) {
    if (size_ == Capacity) return kernel::Status::Busy;
    buf_[(head_ + size_) % Capacity] = m;
    ++size_;
    ++sent_;
    return kernel::Status::Ok;
  }

  // NotFound, wenn der Kanal leer ist.
  kernel::Status recv(Message& out) {
    if (size_ == 0) return kernel::Status::NotFound;
    out = buf_[head_];
    head_ = (head_ + 1) % Capacity;
    --size_;
    return kernel::Status::Ok;
  }

  int size() const { return size_; }
  bool empty() const { return size_ == 0; }
  std::uint32_t totalSent() const { return sent_; }

 private:
  Message buf_[Capacity];
  int head_ = 0;
  int size_ = 0;
  std::uint32_t sent_ = 0;
};

// Meldet die IPC-Schicht im Boot-Protokoll an.
inline void announce() { std::printf("[ipc] ready\n"); }

}  // namespace ipc
