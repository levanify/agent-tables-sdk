import { expect, test } from 'vitest'
import { writeExcel } from './excel.ts'
import { emptyBase } from './model.ts'

test('a list of tables that is none rejects, and is not thrown at once', async () => {
  const written = writeExcel(emptyBase, JSON.parse('null'))
  await expect(written).rejects.toThrow(TypeError)
})
