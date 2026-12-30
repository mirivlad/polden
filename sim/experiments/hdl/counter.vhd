library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

entity counter is
  port (clk, rst, en : in std_logic;
        q : out unsigned(3 downto 0) := "0000");
end entity;

architecture rtl of counter is
begin
  process(clk)
  begin
    if rising_edge(clk) then
      if rst = '1' then
        q <= "0000";
      elsif en = '1' then
        q <= q + "0001";
      end if;
    end if;
  end process;
end architecture;
