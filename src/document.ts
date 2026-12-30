import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx'
import { brief, type Project } from './model'

export async function download(p: Project, version: number) {
  const title = p.name + ' — Project brief v' + (version + 1)
  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({ text: title, heading: HeadingLevel.TITLE, keepNext: true }),
          ...brief(p, version).flatMap(([heading, lines]) => [
            new Paragraph({ text: heading, heading: HeadingLevel.HEADING_1, keepNext: true }),
            ...lines.map((text) => new Paragraph({
              children: text.split(/\r\n?|\n/).map((line, index) =>
                new TextRun({ text: line, break: index ? 1 : 0 })),
              spacing: { after: 160 },
              widowControl: true,
            })),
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
