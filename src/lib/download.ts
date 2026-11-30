// Pobranie pliku wygenerowanego w przeglądarce (eksport XLSX / JSON).
export const downloadBlob = (blob: Blob, fileName: string) => {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.style.display = 'none'
  document.body.append(link)
  link.click()
  link.remove()
  // Część przeglądarek zaczyna pobieranie asynchronicznie.
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

// Nazwa pliku: "goscie-wesele-ani-i-jana-2026-11-30.xlsx".
export const exportFileName = (prefix: string, eventName: string, extension: string, date = new Date()) => {
  const slug = eventName
    .toLocaleLowerCase('pl')
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-')

  return [prefix, slug, day].filter(Boolean).join('-') + `.${extension}`
}
