export function download(value: BlobPart, name: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([value], { type })), link = document.createElement('a')
  link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
}

