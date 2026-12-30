#include "Vcounter.h"
#include <iostream>

int main() {
    Vcounter dut;
    int clk, rst, en;
    while (std::cin >> clk >> rst >> en) {
        dut.clk = clk;
        dut.rst = rst;
        dut.en = en;
        dut.eval();
        std::cout << unsigned(dut.q) << '\n';
    }
    dut.final();
}
