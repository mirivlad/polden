// Bus fixture for 1801BM1/vm80a. Observe only package pins, once per T state.
module probe;
    reg clk = 0, f1 = 0, f2 = 0, reset = 1, ready = 1, intr = 0;
    wire [15:0] addr;
    tri [7:0] data;
    wire hlda, waiting, inte, sync, dbin, wr_n;
    vm80a cpu(clk, f1, f2, reset, addr, data, 1'b0, hlda, ready, waiting, intr, inte, sync, dbin, wr_n);

    reg [7:0] ram[0:65535];
    reg [7:0] status;
    // The interrupting device supplies RST 1, independently of memory.
    assign data = dbin ? (status[0] ? 8'hcf : ram[addr]) : 8'hzz;
    always @(posedge sync) #1 status = data;
    always @(negedge wr_n) #1 ram[addr] = data;

    integer t = -6;
    task tick;
        begin
            f1 = 1; repeat (3) begin #5 clk=1; #5 clk=0; end
            f1 = 0; f2 = 1; repeat (5) begin #5 clk=1; #5 clk=0; end
            f2 = 0; #5 clk=1; #5 clk=0;
            t = t + 1;
        end
    endtask

    localparam FETCH=8'ha2, READ=8'h82, WRITE=8'h00, PUSH=8'h04, ACK=8'h23;
    task cycle(input [7:0] kind, input [15:0] location, input [7:0] value, input integer length);
        integer i;
        reg writing, stall;
        reg [7:0] mask;
        begin
            writing = kind == WRITE || kind == PUSH;
            stall = location == 4;
            // HLTA is undefined on the first fetch after RESET in this RTL.
            mask = t == 1 ? 8'hf7 : 8'hff;
            tick;
            if ({sync,dbin,wr_n,waiting} !== 4'b1010 || addr !== location || (data & mask) !== kind)
                $fatal(1, "T%0d expected SYNC %h at %h, got %b at %h", t-1, kind, location, data, addr);
            ready = !stall;
            tick;
            if ({sync,dbin,wr_n,waiting} !== {1'b0,!writing,2'b10} || addr !== location || data !== value)
                $fatal(1, "T%0d expected %h at %h, got %h at %h", t-1, value, location, data, addr);
            ready = 1;
            if (stall) begin
                tick;
                if ({sync,dbin,wr_n,waiting} !== 4'b0111 || addr !== location || data !== value)
                    $fatal(1, "READY did not extend the read");
            end
            tick;
            if ({sync,dbin,wr_n,waiting} !== {2'b00,!writing,1'b0} || addr !== location ||
                data !== (writing ? value : 8'hzz)) $fatal(1, "T%0d invalid end of cycle", t-1);
            for (i=3; i<length; i=i+1) begin
                tick;
                if ({sync,dbin,wr_n,waiting} !== 4'b0010 || data !== 8'hzz)
                    $fatal(1, "T%0d unexpected bus access", t-1);
            end
        end
    endtask

    initial begin
        {ram[0],ram[1],ram[2]} = 24'h310080;             // LXI SP,8000
        {ram[3],ram[4],ram[5],ram[6]} = 32'h3effc601;   // MVI A,FF / ADI 1
        {ram[7],ram[8],ram[9]} = 24'h320040;             // STA 4000
        {ram[10],ram[11],ram[12]} = 24'h3a0040;         // LDA 4000
        {ram[13],ram[14],ram[15]} = 24'hf5fb00;         // PUSH PSW / EI / NOP
        repeat (6) tick;
        reset = 0;
        tick;
        cycle(FETCH,0,8'h31,4); cycle(READ,1,0,3); cycle(READ,2,8'h80,3);
        cycle(FETCH,3,8'h3e,4); cycle(READ,4,8'hff,3);
        cycle(FETCH,5,8'hc6,4); cycle(READ,6,1,3);
        cycle(FETCH,7,8'h32,4); cycle(READ,8,0,3); cycle(READ,9,8'h40,3);
        cycle(WRITE,16'h4000,0,3);
        cycle(FETCH,10,8'h3a,4); cycle(READ,11,0,3); cycle(READ,12,8'h40,3);
        cycle(READ,16'h4000,0,3);
        cycle(FETCH,13,8'hf5,5);
        cycle(PUSH,16'h7fff,0,3); cycle(PUSH,16'h7ffe,8'h57,3); // Z AC P CY
        intr = 1;
        cycle(FETCH,14,8'hfb,4);
        cycle(FETCH,15,0,4);
        if (inte !== 1) $fatal(1, "missing INTE");
        cycle(ACK,16,8'hcf,5);
        if (inte !== 0) $fatal(1, "INTE after acknowledge");
        intr = 0;
        cycle(PUSH,16'h7ffd,0,3); cycle(PUSH,16'h7ffc,16,3);
        if (t !== 82) $fatal(1, "unexpected interrupt timing");
        cycle(FETCH,8,0,4);
        $display("VM80A: 80 T + 1 WAIT to RST 1 vector, SYNC DBIN WR PSW INTE INTA OK");
    end
endmodule
