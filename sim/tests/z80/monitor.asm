; Z80 / 32 KiB ROM + 32 KiB RAM. IM 1 keyboard, 24 x 6 terminal.
        org 0
        ld sp,0ffffh
        xor a
        ld (08000h),a
        ld hl,greeting
        call puts
        im 1
        ei
idle:   halt
        jr idle

puts:   ld a,(hl)
        or a
        ret z
        out (020h),a
        inc hl
        jr puts

        defs 038h-$
irq:    push af
        push hl
        in a,(010h)
        ld (08001h),a
        cp '?'
        jr z,help
        cp '+'
        jr z,count
        cp 13
        jr z,prompt
        out (020h),a
        jr done
help:   ld hl,commands
        call puts
        jr prompt
count:  ld hl,08000h
        inc (hl)
        ld a,(hl)
        rrca
        rrca
        rrca
        rrca
        call digit
        ld a,(hl)
        call digit
prompt: ld hl,ready
        call puts
done:   pop hl
        pop af
        ei
        reti

digit:  and 15
        add a,'0'
        cp 58
        jr c,emit
        add a,7
emit:   out (020h),a
        ret

greeting: db "POLDEN Z80",13,"? HELP   + COUNT"
ready:    db 13,"> ",0
commands: db 13,"+  INC RAM 8000",13,"TEXT  ECHO",0
