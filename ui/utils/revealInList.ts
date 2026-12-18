/**
 * Scroll `list` the least that shows all of `item`. Not scrollIntoView, which
 * would also scroll the overflow-hidden ancestors the outline and the Files
 * panel sit in.
 */
export function revealInList(list: HTMLElement, item: HTMLElement): void {
  const listBox = list.getBoundingClientRect();
  const itemBox = item.getBoundingClientRect();
  if (itemBox.top < listBox.top) list.scrollTop -= listBox.top - itemBox.top;
  else if (itemBox.bottom > listBox.bottom) list.scrollTop += itemBox.bottom - listBox.bottom;
}
