import { type NextRequest, NextResponse } from 'next/server'
import fs from 'fs'
import path from 'path'

const ADMIN_PASSWORD = "300"
const UPLOAD_DIR = path.join(process.cwd(), 'public', 'uploads')

export async function GET() {
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    try {
      const { list } = await import('@vercel/blob')
      const { blobs } = await list()

      if (blobs.length > 0) {
        const blob = blobs[0]
        return NextResponse.json({
          file: {
            url: blob.url,
            pathname: blob.pathname,
            size: blob.size,
            name: blob.pathname.split('/').pop() || 'download.zip'
          }
        })
      }
    } catch (error) {
      console.error('Error getting file from Vercel Blob:', error)
    }
  }

  // Fallback to local storage
  try {
    if (!fs.existsSync(UPLOAD_DIR)) {
      return NextResponse.json({ file: null })
    }

    const files = fs.readdirSync(UPLOAD_DIR)
    const validFiles = files.filter(file => !file.startsWith('.'))

    if (validFiles.length === 0) {
      return NextResponse.json({ file: null })
    }

    const filename = validFiles[0]
    const filePath = path.join(UPLOAD_DIR, filename)
    const stats = fs.statSync(filePath)

    return NextResponse.json({
      file: {
        url: `/uploads/${filename}`,
        pathname: `uploads/${filename}`,
        size: stats.size,
        name: filename
      }
    })
  } catch (error) {
    console.error('Error getting local file:', error)
    return NextResponse.json({ error: 'Failed to get file' }, { status: 500 })
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const { password } = await request.json()

    if (password !== ADMIN_PASSWORD) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    if (process.env.BLOB_READ_WRITE_TOKEN) {
      try {
        const { list, del } = await import('@vercel/blob')
        const { blobs } = await list()
        for (const blob of blobs) {
          await del(blob.url)
        }
      } catch (error) {
        console.error('Error deleting from Vercel Blob:', error)
      }
    }

    // Delete local files
    if (fs.existsSync(UPLOAD_DIR)) {
      const files = fs.readdirSync(UPLOAD_DIR)
      for (const file of files) {
        const filePath = path.join(UPLOAD_DIR, file)
        fs.unlinkSync(filePath)
      }
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Delete error:', error)
    return NextResponse.json({ error: 'Delete failed' }, { status: 500 })
  }
}

