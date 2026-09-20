package co.antimatter.app.remote

import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

class OfflineQrDecoderTest {
    @Test
    fun `pure decoder reads only local luminance data at every camera rotation`() {
        val payload = "ANTIMATTER-PAIRING-V1?offline-decoder-test"
        val size = 360
        val matrix = QRCodeWriter().encode(payload, BarcodeFormat.QR_CODE, size, size)
        val luma = ByteArray(size * size) { index ->
            if (matrix[index % size, index / size]) 0 else 0xff.toByte()
        }

        listOf(0, 90, 180, 270).forEach { rotation ->
            assertEquals(payload, OfflineQrDecoder().decode(luma, size, size, rotation))
        }
    }

    @Test
    fun `luminance rotation preserves dimensions and pixel order`() {
        val original = byteArrayOf(1, 2, 3, 4, 5, 6)

        rotateLuma(original, width = 3, height = 2, rotationDegrees = 90).also {
            assertEquals(2, it.width)
            assertEquals(3, it.height)
            assertArrayEquals(byteArrayOf(4, 1, 5, 2, 6, 3), it.bytes)
        }
        rotateLuma(original, width = 3, height = 2, rotationDegrees = 180).also {
            assertEquals(3, it.width)
            assertEquals(2, it.height)
            assertArrayEquals(byteArrayOf(6, 5, 4, 3, 2, 1), it.bytes)
        }
        rotateLuma(original, width = 3, height = 2, rotationDegrees = 270).also {
            assertEquals(2, it.width)
            assertEquals(3, it.height)
            assertArrayEquals(byteArrayOf(3, 6, 2, 5, 1, 4), it.bytes)
        }
    }
}
