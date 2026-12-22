export interface SearchInputParts<Status, Field, Sort, Filters extends object> {
  language: string
  page: number
  offset: number
  statuses: Status
  term: string
  searchFields: Field
  manufacturers?: string[]
  sortInputs: Sort
  filters: Filters
  userId?: number
  companyId?: number
}

/** `fetchSearch`'s product-search input; key order is the data-cache key, keep it. */
export function buildSearchProductInput<Status, Field, Sort, Filters extends object>(
  p: SearchInputParts<Status, Field, Sort, Filters>
) {
  return {
    language: p.language,
    page: p.page,
    offset: p.offset,
    statuses: p.statuses,
    hidden: false,
    ...(p.term && { term: p.term, searchFields: p.searchFields }),
    // Absent unless set, so a plain search body (and its cache key) is unchanged.
    ...(p.manufacturers?.length && { manufacturers: p.manufacturers }),
    sortInputs: p.sortInputs,
    ...p.filters,
    ...(p.userId !== undefined && { userId: p.userId }),
    ...(p.companyId !== undefined && { companyId: p.companyId }),
  }
}
