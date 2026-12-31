import { z } from 'zod'

/** What people and agents send to fill a table from elsewhere. */
export const minutes = z.int().min(15).max(1_440)
const address = z.url({ protocol: /^https?$/ }).max(2_000)
export const fromView = z
  .strictObject({
    base: z.string().describe('The ID of another base that this person can open'),
    table: z.string().describe('The ID or name of its table'),
    view: z.string().describe('The ID or name of the view. What it hides and filters out stays there'),
  })
  .describe('Fill the table from a view of another base')
export const fromCsv = z
  .strictObject({
    url: address.describe('An address that gives CSV with headings in the first line. SEND_TO has to allow its host'),
    match: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe('The column that tells the records apart. The first one if left out'),
    minutes: minutes
      .optional()
      .describe('How often it is read, from 15 minutes to 1440, which is a day. 60 if left out'),
  })
  .describe('Fill the table from a CSV address')
export const syncAsked = {
  name: z.string().trim().min(1).max(200).describe('The name of the new table'),
  view: fromView.optional(),
  csv: fromCsv.optional(),
  keeps: z.boolean().optional().describe('Keep records here that are gone there. They are deleted if left out'),
}
export const syncChanged = {
  view: fromView.optional(),
  csv: fromCsv.partial().optional(),
  keeps: syncAsked.keeps,
}
