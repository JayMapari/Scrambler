import { effectiveStatus, type Item, type Review, type Status } from './model.ts'

export function filterRequirements(
  review: Review,
  status: Status | 'All',
  query: string,
): { item: Item; id: number }[] {
  const normalizedQuery = query.trim().toLocaleLowerCase()

  return review.items
    .map((item, id) => ({ item, id }))
    .filter(({ item, id }) => {
      const displayStatus = effectiveStatus(item)
      if (status !== 'All' && displayStatus !== status) return false
      if (!normalizedQuery) return true

      const linkedQuestions = review.questions.filter(
        (q) => q.item === id || q.related === id,
      )
      const searchableText = [
        item.text,
        item.source,
        item.status,
        displayStatus,
        item.category,
        item.criterion?.text ?? '',
        item.criterion?.status ?? '',
        ...linkedQuestions.flatMap((q) => [
          q.prompt,
          q.answer ?? '',
          q.followUp ?? '',
        ]),
      ]
        .join(' ')
        .toLocaleLowerCase()

      return searchableText.includes(normalizedQuery)
    })
}
