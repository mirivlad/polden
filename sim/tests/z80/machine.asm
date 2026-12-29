; Original 64 KiB diagnostic for the four combinations of DOSEN/ and ROM2.
; Each page is addressed at 0000..3FFFh. The 8100h trampoline fetch releases DOS.
        org 0
        di
        ld sp,0afffh
        ld a,1
        ld (8003h),a
        ld a,0c3h
        ld (8100h),a
        ld hl,0
        ld (8101h),hl
        jp 8100h

; DOS selected on M1 at 3D00h. First byte is a NOP on BOTH pages.
        defs 4000h+3d00h-$,0ffh
        nop
        ld a,7
        ld (8003h),a
        ld a,0ch
        out (0ffh),a
        ld a,1
        out (05fh),a
        ld hl,9000h
        ld a,80h
        out (01fh),a
poll:   in a,(0ffh)
        and 0c0h
        jr z,poll
        jp m,loaded-4000h
        in a,(07fh)
        ld (hl),a
        inc hl
        jr poll
loaded: in a,(01fh)
        ld (8006h),a
        ld hl,0100h
        ld (8101h),hl
        jp 8100h

; Normal reset page after leaving the service page.
        defs 8000h-$,0ffh
        ld a,(8003h)
        or 2
        ld (8003h),a
        ld bc,7ffdh
        ld a,10h
        out (c),a
switched:
        halt
        defs 8000h+38h-$,0ffh
irq:    push af
        ld a,(8001h)
        inc a
        ld (8001h),a
        pop af
        ei
        reti
        defs 8180h-$,0ffh
        jp 0200h
        defs 8000h+200h-$,0ffh
        ld bc,7ffdh
        ld d,0
fill:   ld a,d
        call select-8000h
        ld a,d
        xor 0a5h
        ld (0fff0h),a
        inc d
        bit 6,d
        jr z,fill
check:  dec d
        ld a,d
        call select-8000h
        ld a,(0fff0h)
        xor 0a5h
        cp d
        jp nz,fault-8000h
        or a
        jr nz,check
        ld a,64
        ld (8004h),a

; Attribute planes in banks 5 and 7.
        ld a,7
        out (c),a
        ld hl,5800h
        ld de,0d800h
        ld b,24
row:    ld c,32
column: ld a,l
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

; DD32 and DD20 select the two tone generators. Measure channel A.
        ld a,0feh
        ld d,125
        call tone-8000h
        ld a,0ffh
        ld d,175
        call tone-8000h
        ld a,0a5h
        ld (8000h),a
        im 1
        ei
loop:   halt
        ld bc,0fefeh
        in a,(c)
        ld (8002h),a
        and 2
        xor 2
        rlca
        rlca
        ld bc,7ffdh
        out (c),a
        in a,(1fh)
        ld (8008h),a
        in a,(9fh)
        ld (8009h),a
        jr loop
fault:  ld a,0eeh
        ld (8000h),a
        ld a,d
        ld (8005h),a
        halt
        jr fault
select: and 38h
        rlca
        rlca
        ld h,a
        ld a,d
        and 7
        or h
        out (c),a
        ret
tone:   ld bc,0fffdh
        out (c),a
        xor a
        out (c),a
        ld b,0bfh
        out (c),d
        ld b,0ffh
        ld a,7
        out (c),a
        ld b,0bfh
        ld a,3eh
        out (c),a
        ld b,0ffh
        ld a,8
        out (c),a
        ld b,0bfh
        ld a,12
        out (c),a
        ret

; Fourth page contains the DOS entry point and the return from the second trampoline.
        defs switched+4000h-$,0ffh
        jp 3d00h
        defs 0c100h-$,0ffh
        ld a,(8003h)
        or 8
        ld (8003h),a
        ld a,(8006h)
        or a
        jr nz,skip
        ld hl,(90feh)
        ld de,534dh
        or a
        sbc hl,de
        jr nz,skip
        call 9000h
        ld a,(8000h)
        ld (8007h),a
skip:   ld bc,7ffdh
        xor a
        ld (8000h),a
        defs 0c17eh-$,0
        out (c),a
back:
        defs 0fd00h-$,0ffh
        nop
        halt
        defs 10000h-$,0ffh
