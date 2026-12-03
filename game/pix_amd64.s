#include "textflag.h"

// func expandRGB(dst []byte, n int, src []uint32)
//
// Bytes, not words: the UI frame is packed 0x00RRGGBB, and the window wants
// R,G,B,255 in memory. Little-endian storage puts a pixel down as B,G,R,0, so the
// red and blue bytes have to swap and the alpha byte be set. Four pixels ride in
// one register: two shifts, three masks, three ORs.
//
//   dst byte order wanted:   R  G  B  FF
//   from 0x00RRGGBB:         R = c>>16, G = c>>8, B = c
//
// SSE2 only, so it runs on every 64-bit x86 machine without a CPUID dance.
TEXT ·expandRGB(SB), NOSPLIT, $0-56
	MOVQ dst_base+0(FP), DI
	MOVQ n+24(FP), CX
	MOVQ src_base+32(FP), SI
	CMPQ CX, $4
	JB   tail

	MOVL $0xff000000, AX
	MOVQ AX, X0
	PSHUFD $0, X0, X0 // alpha byte
	MOVL $0x00ff0000, AX
	MOVQ AX, X1
	PSHUFD $0, X1, X1 // red lane after the shift
	MOVL $0x0000ff00, AX
	MOVQ AX, X2
	PSHUFD $0, X2, X2 // green lane, already in place
	MOVL $0x000000ff, AX
	MOVQ AX, X3
	PSHUFD $0, X3, X3 // blue lane after the shift

loop4:
	MOVOU (SI), X4
	MOVOU X4, X5
	MOVOU X4, X6
	PSLLL $16, X4
	PAND  X1, X4 // B into the red lane
	PAND  X2, X5 // G stays put
	PSRLL $16, X6
	PAND  X3, X6 // R into the blue lane
	POR   X5, X4
	POR   X6, X4
	POR   X0, X4
	MOVOU X4, (DI)

	ADDQ $16, SI
	ADDQ $16, DI
	SUBQ $4, CX
	CMPQ CX, $4
	JAE  loop4

tail:
	TESTQ CX, CX
	JZ    done
	MOVL  $0xff000000, R8
tail1:
	MOVL (SI), AX
	BSWAPL AX       // B G R 0 -> 0 R G B
	SHRL  $8, AX    // 00BBGGRR -> 0x00BBGGRR
	ORL   R8, AX
	MOVL  AX, (DI)
	ADDQ  $4, SI
	ADDQ  $4, DI
	DECQ  CX
	JNZ   tail1
done:
	RET
