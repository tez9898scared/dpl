import { type NextRequest, NextResponse } from 'next/server'
import fs from 'fs'
import path from 'path'

const ADMIN_PASSWORD = "300"
const UPLOAD_DIR = path.join(process.cwd(), 'public', 'uploads')

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData()
    const file = formData.get('file') as File
    const password = formData.get('password') as string

    if (password !== ADMIN_PASSWORD) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    if (!file) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 })
    }

    // 1. Upload to Vercel Blob if token exists
    if (process.env.BLOB_READ_WRITE_TOKEN) {
      try {
        const { put, del, list } = await import('@vercel/blob')

        // Delete any existing files first (only keep one file at a time)
        const { blobs } = await list()
        for (const blob of blobs) {
          await del(blob.url)
        }

        const blob = await put(file.name, file, {
          access: 'public',
        })

        return NextResponse.json({ 
          url: blob.url,
          pathname: blob.pathname,
          size: file.size,
          name: file.name
        })
      } catch (error) {
        console.error('Error uploading to Vercel Blob:', error)
      }
    }

    // 2. Local storage fallback
    // Ensure upload directory exists
    if (!fs.existsSync(UPLOAD_DIR)) {
      fs.mkdirSync(UPLOAD_DIR, { recursive: true })
    }

    // Delete any existing local files first
    const files = fs.readdirSync(UPLOAD_DIR)
    for (const f of files) {
      const filePath = path.join(UPLOAD_DIR, f)
      fs.unlinkSync(filePath)
    }

    // Write file to uploads directory
    const filePath = path.join(UPLOAD_DIR, file.name)
    const arrayBuffer = await file.arrayBuffer()
    const buffer = Buffer.from(arrayBuffer)
    fs.writeFileSync(filePath, buffer)

    return NextResponse.json({ 
      url: `/uploads/${file.name}`,
      pathname: `uploads/${file.name}`,
      size: file.size,
      name: file.name
    })
  } catch (error) {
    console.error('Upload error:', error)
    return NextResponse.json({ error: 'Upload failed' }, { status: 500 })
  }
}

