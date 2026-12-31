import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx'
import type { Report } from './report'

export async function download(report: Report) {
  const title = report.name + ' — ' + report.title
  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({ text: title, heading: HeadingLevel.TITLE, keepNext: true }),
          new Paragraph(report.author),
          new Paragraph(report.metrics.map(m => m.count + ' ' + m.label).join('    ·    ')),
          new Paragraph('Version update · ' + report.change),
          ...report.sections.flatMap(({ title, entries }) => [
            new Paragraph({ text: title, heading: HeadingLevel.HEADING_1, keepNext: true }),
            ...entries.flatMap(entry => [entry.text, entry.detail, entry.answer, entry.decision]
              .filter((line): line is string => !!line).map((text) => new Paragraph({
              children: text.split(/\r\n?|\n/).map((line, index) =>
                new TextRun({ text: line, break: index ? 1 : 0 })),
              spacing: { after: 160 },
              widowControl: true,
            }))),
          ]),
        ],
      },
    ],
  })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(await Packer.toBlob(doc))
  link.download = title + '.docx'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
