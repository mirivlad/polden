; Z80 3.5 MHz. Read A:0/0/1 into RAM, run the signed diagnostic
; sector and copy it to A:0/0/2. 8000h = boot result, 8001h/02h = status.
        org 0
        di
        ld sp,0ffffh
        ld hl,8000h
        ld (hl),0
        inc hl
        ld (hl),0ffh
        inc hl
        ld (hl),0ffh
        ld a,0ch
        out (0ffh),a
        ld a,1
        out (05fh),a
        ld hl,9000h
        ld a,80h
        out (01fh),a
read:   in a,(0ffh)
        and 0c0h
        jr z,read
        jp m,loaded
        in a,(07fh)
        ld (hl),a
        inc hl
        jr read
loaded: in a,(01fh)
        ld (8001h),a
        or a
        jr nz,stop
        ld hl,(90feh)
        ld de,534dh
        or a
        sbc hl,de
        jr nz,stop
        call 9000h
        ld a,2
        out (05fh),a
        ld hl,9000h
        ld a,0a0h
        out (01fh),a
write:  in a,(0ffh)
        and 0c0h
        jr z,write
        jp m,saved
        ld a,(hl)
        out (07fh),a
        inc hl
        jr write
saved:  in a,(01fh)
        ld (8002h),a
stop:   halt
        jr stop
