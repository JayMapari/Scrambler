import pdfMake from 'pdfmake/build/pdfmake'
import fonts from 'pdfmake/build/vfs_fonts'
import type { Content, TDocumentDefinitions } from 'pdfmake/interfaces'
import type { Report } from './report'

pdfMake.addVirtualFileSystem(fonts)

export async function download(report: Report) {
  const ink = '#191932'
  const purple = '#5940be'
  const mute = '#505977'
  const title = report.name + ' — ' + report.title
  const content: Content[] = [
    { text: report.name, fontSize: 25, bold: true, marginBottom: 5 },
    { text: report.title, color: purple, fontSize: 15, bold: true },
    { text: report.author, color: mute, fontSize: 9, margin: [0, 4, 0, 15] },
    {
      table: {
        widths: ['*', '*', '*', '*'],
        body: [report.metrics.map(m => ({
          stack: [{ text: String(m.count), fontSize: 16, bold: true, color: purple },
            { text: m.label, fontSize: 9, color: mute }],
          margin: [5, 6, 5, 6], fillColor: '#f2f1fc',
        }))],
      },
      layout: 'noBorders',
    },
    { text: [{ text: 'Version update    ', bold: true }, report.change], margin: [0, 11, 0, 3] },
  ]
  for (const section of report.sections) {
    content.push({ text: section.title, headlineLevel: 1, fontSize: 14, bold: true,
      color: purple, margin: [0, 15, 0, 5] })
    for (const entry of section.entries) {
      content.push({ text: entry.text, bold: !!entry.answer, marginTop: 4,
        headlineLevel: entry.answer ? 2 : undefined })
      if (entry.detail) content.push({ text: entry.detail, fontSize: 9, color: mute, marginTop: 2 })
      if (entry.answer) {
        content.push({ text: entry.answer, margin: [12, 5, 0, 3] },
          { text: entry.decision!, margin: [12, 0, 0, 7], fontSize: 9,
            color: entry.accepted ? '#087461' : mute })
      }
    }
  }
  const doc: TDocumentDefinitions = {
    info: { title }, pageSize: 'A4', pageMargins: [48, 58, 48, 58],
    defaultStyle: { fontSize: 10.5, lineHeight: 1.25, color: ink },
    header: { text: 'SCRAMBLER', color: purple, bold: true, characterSpacing: 2, fontSize: 9, margin: [48, 26] },
    footer: (page, total) => ({ columns: [report.title, { text: page + ' / ' + total, alignment: 'right' }],
      fontSize: 9, color: mute, margin: [48, 20] }),
    pageBreakBefore: (node, context) => !!node.headlineLevel && !context.getFollowingNodesOnPage().length,
    content,
  }
  await pdfMake.createPdf(doc).download(title + '.pdf')
}
