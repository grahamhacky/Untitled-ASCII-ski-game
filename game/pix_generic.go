//go:build !amd64

package game

// expandRGB is the portable version of the assembly fast path.
func expandRGB(dst []byte, n int, src []uint32) {
	for i := 0; i < n; i++ {
		c := src[i]
		o := i * 4
		dst[o] = byte(c >> 16)
		dst[o+1] = byte(c >> 8)
		dst[o+2] = byte(c)
		dst[o+3] = 255
	}
}
