import Flatbush from "flatbush"
import type { ISpatialIndex } from "./SpatialIndex"

export class FlatbushIndex<T> implements ISpatialIndex<T> {
  private index: Flatbush | null = null
  private items: T[] = []
  private boxes: number[] = []
  private currentIndex = 0
  private capacity: number
  private isFinished = false

  constructor(numItems: number) {
    this.capacity = Math.max(0, numItems)
  }

  insert(item: T, minX: number, minY: number, maxX: number, maxY: number) {
    if (this.currentIndex >= this.capacity) {
      throw new Error("Exceeded initial capacity")
    }
    this.items[this.currentIndex] = item
    this.boxes.push(minX, minY, maxX, maxY)
    this.currentIndex++
    this.isFinished = false
    this.index = null
  }

  finish() {
    if (this.isFinished) return
    if (this.currentIndex === 0) {
      this.index = null
      this.isFinished = true
      return
    }
    const flatbush = new Flatbush(this.currentIndex)
    for (let i = 0; i < this.currentIndex; i++) {
      const offset = i * 4
      flatbush.add(
        this.boxes[offset]!,
        this.boxes[offset + 1]!,
        this.boxes[offset + 2]!,
        this.boxes[offset + 3]!,
      )
    }
    flatbush.finish()
    this.index = flatbush
    this.isFinished = true
  }

  search(minX: number, minY: number, maxX: number, maxY: number): T[] {
    if (this.currentIndex === 0) return []
    if (!this.isFinished) {
      this.finish()
    }
    if (!this.index) return []
    const ids = this.index.search(minX, minY, maxX, maxY)
    const results: T[] = []
    for (const id of ids) {
      if (id >= 0 && id < this.items.length) {
        results.push(this.items[id]!)
      }
    }
    return results
  }

  clear() {
    this.items = []
    this.boxes = []
    this.currentIndex = 0
    this.index = null
    this.isFinished = false
  }
}
