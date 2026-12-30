library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

entity check_counter is end entity;
architecture bench of check_counter is
  signal clk, rst, en : std_logic := '0';
  signal q : unsigned(3 downto 0);
begin
  dut: entity work.counter port map(clk, rst, en, q);
  process
    variable expected : natural := 0;
  begin
    for i in 0 to 39 loop
      if i = 23 then
        rst <= '1';
        expected := 0;
      else
        rst <= '0';
        if i = 18 then
          en <= '0';
        else
          en <= '1';
          expected := (expected + 1) mod 16;
        end if;
      end if;
      wait for 5 ns;
      clk <= '1';
      wait for 5 ns;
      assert to_integer(q) = expected severity failure;
      clk <= '0';
    end loop;
    report "40 rising edges OK";
    wait;
  end process;
end architecture;
