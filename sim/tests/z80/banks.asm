; Diagnostic for two 16 KiB ROM pages starting at the reset page.
; The assembler fixture sets byte 4 to the number of banks fitted (8 or 64).
org 0
    di
    jp start
banks:
    db 64
    defs 38h-$,0
irq:
    push af
    ld a,(8001h)
    inc a
    ld (8001h),a
    pop af
    ei
    reti
start:
    ld bc,7ffdh
    ld a,40h
    ld (0fff0h),a
    ld a,10h
    out (c),a
second:
    jp fail
    defs 80h-$,0
back:
    ld a,d
    cp 5ah
    jp nz,fail
    ld (8003h),a
; The reset bank must match bank zero selected on return.
    ld a,(0fff0h)
    cp 40h
    jp nz,fail
    ld a,(banks)
    ld e,a
    ld d,0
write:
    ld a,d
    and 38h
    rlca
    rlca
    ld h,a
    ld a,d
    and 7
    or h
    out (c),a
    ld a,d
    add a,40h
    ld (0fff0h),a
    inc d
    ld a,d
    cp e
    jr nz,write
verify:
    dec d
    ld a,d
    and 38h
    rlca
    rlca
    ld h,a
    ld a,d
    and 7
    or h
    out (c),a
    ld a,(0fff0h)
    sub 40h
    cp d
    jp nz,fail
    or a
    jr nz,verify
    ld a,(7ff0h)
    cp 45h
    jp nz,fail
    ld a,(0bff0h)
    cp 42h
    jp nz,fail
; SRAM powers up clear in SIM. Paint two different attribute planes.
    ld a,7
    out (c),a
    ld hl,5800h
    ld de,0d800h
    ld b,24
row:
    ld c,32
column:
    ld a,l
    rrca
    rrca
    and 7
    rlca
    rlca
    rlca
    or 40h
    ld (hl),a
    xor 38h
    ld (de),a
    inc hl
    inc de
    dec c
    jr nz,column
    djnz row
    ld sp,0afffh
    ld a,(banks)
    ld (8004h),a
    xor a
    ld (8001h),a
    ld (8005h),a
    ld a,0a5h
    ld (8000h),a
    im 1
    ei
loop:
    halt
    ld bc,0fefeh
    in a,(c)
    ld (8002h),a
    ld bc,7ffdh
    bit 2,a
    jr z,lock
    and 2
    xor 2
    rlca
    rlca
    out (c),a
    jr loop
lock:
    ld a,28h
    out (c),a
    ld a,1
    out (c),a
    ld a,(0fff0h)
    ld (8005h),a
    jr loop
fail:
    ld a,0eeh
    ld (8000h),a
    halt
    jr fail
; Execute this code from the other ROM page and return through the first.
    defs 4000h+second-$,0ffh
    jp alternate-4000h
    defs 4000h+back-5-$,0ffh
alternate:
    ld d,5ah
    xor a
    out (c),a
