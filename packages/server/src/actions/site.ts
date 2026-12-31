import { Context } from 'effect'
import type { MapTiles } from '../rules/maps.ts'

/** Where this server is, as whoever runs it has set it up. */
export class Site extends Context.Service<
  Site,
  {
    /** The address people open, such as https://tables.example.com. */
    readonly origin: string
    /** How many proxies stand in front. */
    readonly proxies: number
    readonly maps?: MapTiles | undefined
  }
>()('tables/Site') {}
