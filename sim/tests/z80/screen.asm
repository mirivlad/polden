; 48 KiB diagnostic. No stack or interrupts until every byte has been checked.
org 0
    di
    jp start
    defs 38h-$,0
frame:
    push af
    ld a,(5c01h)
    inc a
    ld (5c01h),a
    pop af
    ei
    reti
start:
    ld hl,4000h
fill:
    ld a,h
    xor l
    ld (hl),a
    inc hl
    ld a,h
    or l
    jr nz,fill
    ld hl,4000h
check:
    ld a,h
    xor l
    cp (hl)
    jr nz,fault
    inc hl
    ld a,h
    or l
    jr nz,check
; Diagonals, with different directions in alternate columns.
    ld hl,4000h
row:
    ld d,80h
    ld b,16
    ld e,1
    ld a,h
    and 7
    jr z,draw
    ld c,a
rotate:
    sla e
    rrc d
    dec c
    jr nz,rotate
draw:
    ld (hl),d
    inc hl
    ld (hl),e
    inc hl
    djnz draw
    ld a,h
    cp 58h
    jr nz,row
; Eight bright paper colours, contrasting ink.
attributes:
    ld a,l
    and 1ch
    rlca
    ld b,a
    rrca
    rrca
    rrca
    xor 47h
    or b
    ld (hl),a
    inc hl
    ld a,h
    cp 5bh
    jr nz,attributes
    ld sp,0ffffh
    xor a
    ld (5c01h),a
    ld a,0a5h
    ld (5c00h),a
    im 1
    ei
    ld d,1
loop:
    ld bc,0fefeh
    in a,(c)
    ld (5c02h),a
    and 2
    xor 3
    ld e,a
    ld a,d
    xor 10h
    and 10h
    or e
    ld d,a
    out (0feh),a
    ld b,130
delay:
    djnz delay
    jr loop
fault:
    ld a,0eeh
    ld (5c00h),a
    ld a,2
    out (0feh),a
    halt
