import { distance, pointOf } from '../places.ts'
import { asText, type Fns } from './plain.ts'

const degreesOf = (part: 'latitude' | 'longitude', example: string, gives: string) => ({
  takes: 'place',
  says: `The ${part} of a location, in degrees. Blank if it is only an address.`,
  example,
  gives,
  least: 1,
  most: 1,
})
export const places: Fns = {
  LATITUDE: {
    ...degreesOf('latitude', 'LATITUDE("Office (1.3521, 103.8198)")', '1.3521'),
    run: ([place = null]) => pointOf(asText(place))?.latitude ?? null,
  },
  LONGITUDE: {
    ...degreesOf('longitude', 'LONGITUDE("Office (1.3521, 103.8198)")', '103.8198'),
    run: ([place = null]) => pointOf(asText(place))?.longitude ?? null,
  },
  DISTANCE: {
    takes: 'place, other place',
    says: 'How far two locations are from each other in kilometres, in a straight line. Blank if one has no point.',
    example: 'DISTANCE("0, 0", "0, 180")',
    gives: '20015.114',
    least: 2,
    most: 2,
    run: ([from = null, to = null]) => {
      const one = pointOf(asText(from)),
        other = pointOf(asText(to))
      return one === undefined || other === undefined ? null : Number(distance(one, other).toFixed(3))
    },
  },
}
