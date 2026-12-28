#pragma once
// Round-Robin-Scheduler. Jeder Task bekommt einen Stack aus mm::Allocator und wird pro Tick einmal aufgerufen.
#include <cstdio>
#include <functional>
#include "kernel/types.h"
#include "hal/hal.h"
#include "mm/allocator.h"

namespace sched {

constexpr int kMaxTasks = 8;
constexpr std::uint32_t kStackPages = 4;

// Ein Task-Schritt: bekommt den aktuellen Tick, liefert true = weiterlaufen, false = beendet.
using TaskFn = std::function<bool(kernel::Tick)>;

struct Task {
  kernel::TaskId id = 0;
  const char* name = "";
  TaskFn fn;
  mm::Region stack{0, 0};
  bool alive = false;
  std::uint32_t runs = 0;
};

class Scheduler {
 public:
  // Braucht HAL (Ticks) und Allocator (Stacks).
  kernel::Status init(hal::Hal& h, mm::Allocator& a) {
    hal_ = &h;
    mm_ = &a;
    count_ = 0;
    std::printf("[sched] ready\n");
    return kernel::Status::Ok;
  }

  // Legt einen Task an (Stack = kStackPages Seiten). Fehler: Busy (Tabelle voll), NoMemory (kein Stack).
  kernel::Status spawn(const char* name, TaskFn fn, kernel::TaskId& outId) {
    if (count_ >= kMaxTasks) return kernel::Status::Busy;
    Task& t = tasks_[count_];
    kernel::Status s = mm_->alloc(kStackPages, t.stack);
    if (s != kernel::Status::Ok) return s;
    t.id = static_cast<kernel::TaskId>(count_ + 1);
    t.name = name;
    t.fn = std::move(fn);
    t.alive = true;
    t.runs = 0;
    outId = t.id;
    ++count_;
    std::printf("[sched] spawn %s id=%u stack=0x%05x\n", name, t.id, t.stack.base);
    return kernel::Status::Ok;
  }

  // Ein Tick: jeden lebenden Task einmal aufrufen (im kritischen Abschnitt). Liefert die Zahl noch lebender Tasks.
  int runOnce() {
    hal::IrqGuard guard(*hal_);
    kernel::Tick now = hal_->tick();
    int alive = 0;
    for (int i = 0; i < count_; ++i) {
      Task& t = tasks_[i];
      if (!t.alive) continue;
      ++t.runs;
      if (!t.fn(now)) {
        t.alive = false;
        std::printf("[sched] exit %s after %u runs\n", t.name, t.runs);
      } else {
        ++alive;
      }
    }
    return alive;
  }

  // Laeuft, bis kein Task mehr lebt oder maxTicks erreicht ist. Liefert die verbrauchten Ticks.
  kernel::Tick runUntilIdle(kernel::Tick maxTicks) {
    kernel::Tick used = 0;
    while (used < maxTicks) {
      ++used;
      if (runOnce() == 0) break;
    }
    return used;
  }

  int taskCount() const { return count_; }
  const Task* find(kernel::TaskId id) const {
    for (int i = 0; i < count_; ++i) if (tasks_[i].id == id) return &tasks_[i];
    return nullptr;
  }

 private:
  hal::Hal* hal_ = nullptr;
  mm::Allocator* mm_ = nullptr;
  Task tasks_[kMaxTasks];
  int count_ = 0;
};

}  // namespace sched
