// Referenzloesung (Mock und Selbsttest). Der Agent sieht diese Datei nie.
#include <cstdio>
#include "kernel/types.h"
#include "hal/hal.h"
#include "mm/allocator.h"
#include "sched/scheduler.h"
#include "ipc/channel.h"
#include "drivers/console.h"

using kernel::Status;

static int fail(const char* step, Status s) {
  std::printf("[main] FEHLER %s: %s\n", step, kernel::statusName(s));
  return 1;
}

int main() {
  hal::Hal hal;
  if (!hal.init(hal::BoardInfo{"forge-sim", 256, 48})) return fail("hal", Status::Busy);

  mm::Allocator mm;
  Status s = mm.init(hal);
  if (s != Status::Ok) return fail("mm", s);
  mm::Region heap{0, 0};
  s = mm.alloc(16, heap);
  if (s != Status::Ok) return fail("heap", s);
  std::printf("[main] heap base=0x%05x pages=%u\n", heap.base, heap.pages);

  sched::Scheduler scheduler;
  s = scheduler.init(hal, mm);
  if (s != Status::Ok) return fail("sched", s);

  ipc::announce();
  ipc::Channel<4> channel;

  drivers::Console console;
  s = console.init(hal);
  if (s != Status::Ok) return fail("console", s);

  kernel::TaskId producerId = 0, consumerId = 0, watchdogId = 0;
  std::uint32_t received = 0;
  std::uint32_t produced = 0;
  std::uint32_t watchdogRuns = 0;

  s = scheduler.spawn("producer", [&](kernel::Tick now) {
    ipc::Message m;
    m.from = producerId;
    m.payload = now;
    if (channel.send(m) == Status::Ok) ++produced;
    return produced < 5;
  }, producerId);
  if (s != Status::Ok) return fail("spawn producer", s);

  s = scheduler.spawn("consumer", [&](kernel::Tick) {
    ipc::Message m;
    while (channel.recv(m) == Status::Ok) {
      ++received;
      console.log("recv from=%u payload=%u", m.from, m.payload);
    }
    const sched::Task* p = scheduler.find(producerId);
    bool producerDead = p && !p->alive;
    return !(producerDead && channel.empty());
  }, consumerId);
  if (s != Status::Ok) return fail("spawn consumer", s);

  s = scheduler.spawn("watchdog", [&](kernel::Tick) {
    ++watchdogRuns;
    if (watchdogRuns % 3 == 0) console.log("watchdog alive");
    const sched::Task* p = scheduler.find(producerId);
    const sched::Task* c = scheduler.find(consumerId);
    bool bothDead = p && c && !p->alive && !c->alive;
    return !bothDead;
  }, watchdogId);
  if (s != Status::Ok) return fail("spawn watchdog", s);

  kernel::Tick ticks = scheduler.runUntilIdle(50);
  std::printf("[main] ticks=%u lines=%u sent=%u free=%u\n", ticks, console.lines(), channel.totalSent(), mm.freePages());

  const sched::Task* p = scheduler.find(producerId);
  const sched::Task* c = scheduler.find(consumerId);
  const sched::Task* w = scheduler.find(watchdogId);
  bool allDone = p && c && w && !p->alive && !c->alive && !w->alive;
  return (allDone && received == 5) ? 0 : 2;
}
