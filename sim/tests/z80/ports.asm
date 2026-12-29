; Z80 bench. Scan all eight rows, read joystick and verify PSG register 8.
; Generator 1.6 MHz, tone periods 100, 200 and 250.
org 0
    di
    ld sp,0ffffh
    ld hl,registers
    ld e,0
load:
    ld bc,0fffdh
    out (c),e
    ld b,0bfh
    ld a,(hl)
    out (c),a
    inc hl
    inc e
    ld a,e
    cp 11
    jr nz,load
    ld bc,0fffdh
    ld a,8
    out (c),a
    in a,(c)
    ld (8009h),a
scan:
    ld hl,8000h
    ld bc,0fefeh
row:
    in a,(c)
    ld (hl),a
    inc hl
    rlc b
    jr c,row
    in a,(01fh)
    ld (8008h),a
    jr scan
registers:
    db 100,0,200,0,250,0,0,38h,12,10,8
