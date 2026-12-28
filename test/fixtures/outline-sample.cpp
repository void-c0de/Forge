#include <iostream>
#include "spiel.h"

namespace game {

struct Punkt {
  int x;
  int y;
};

int add(int a, int b) {
  if (a > b) {
    return a;
  }
  int c = a + b;
  return c;
}

void Spiel::update(float dt) {
  for (int i = 0; i < 3; ++i) {
    std::cout << i;
  }
}

}

int main(int argc, char** argv) {
  return 0;
}
