import { expect, test } from "bun:test"
import { FlatbushIndex } from "../lib/data-structures/FlatbushIndex"

test("handles empty index without throwing on finish or search", () => {
  const index = new FlatbushIndex<string>(0)
  expect(() => index.finish()).not.toThrow()
  expect(index.search(0, 0, 10, 10)).toEqual([])
  expect(() => index.insert("overflow", 0, 0, 1, 1)).toThrow(
    "Exceeded initial capacity",
  )
})

test("supports partial capacity fill and idempotent finish", () => {
  const index = new FlatbushIndex<string>(5)
  index.insert("first", 0, 0, 2, 2)
  index.insert("second", 10, 10, 12, 12)

  expect(() => index.finish()).not.toThrow()
  expect(() => index.finish()).not.toThrow()
  expect(index.search(1, 1, 3, 3)).toEqual(["first"])
  expect(index.search(11, 11, 13, 13)).toEqual(["second"])
  expect(index.search(4, 4, 8, 8)).toEqual([])
})

test("preserves falsy indexed items such as 0, empty string, and false", () => {
  const numberIndex = new FlatbushIndex<number>(2)
  numberIndex.insert(0, 0, 0, 2, 2)
  numberIndex.insert(1, 10, 10, 12, 12)
  numberIndex.finish()
  expect(numberIndex.search(0, 0, 1, 1)).toEqual([0])

  const stringIndex = new FlatbushIndex<string>(2)
  stringIndex.insert("", 0, 0, 2, 2)
  stringIndex.insert("non-empty", 10, 10, 12, 12)
  stringIndex.finish()
  expect(stringIndex.search(0, 0, 1, 1)).toEqual([""])

  const booleanIndex = new FlatbushIndex<boolean>(2)
  booleanIndex.insert(false, 0, 0, 2, 2)
  booleanIndex.insert(true, 10, 10, 12, 12)
  booleanIndex.finish()
  expect(booleanIndex.search(0, 0, 1, 1)).toEqual([false])
})

test("auto-finishes on search and supports clear followed by reuse", () => {
  const index = new FlatbushIndex<string>(3)
  index.insert("before-clear", 0, 0, 2, 2)

  expect(index.search(0, 0, 1, 1)).toEqual(["before-clear"])

  index.clear()
  expect(index.search(0, 0, 10, 10)).toEqual([])
  expect(() => index.finish()).not.toThrow()

  index.insert("after-clear", 5, 5, 7, 7)
  index.finish()
  expect(index.search(0, 0, 2, 2)).toEqual([])
  expect(index.search(5, 5, 6, 6)).toEqual(["after-clear"])
})
