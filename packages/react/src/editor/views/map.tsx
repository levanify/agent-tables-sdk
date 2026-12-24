import {
  type Base,
  canPlace,
  colorsIn,
  type Field,
  fieldsOf,
  type MapPoint,
  nameOf,
  placeOf,
  placeText,
  pointOf,
  type RawEdit,
  type Row,
  type Table,
  type View,
} from '@agent-tables/engine'
import { type KeyboardEvent, type PointerEvent, type ReactNode, type RefCallback, useRef, useState } from 'react'
import { useMayBuild, useMayWrite } from '../../cells/base-now.ts'
import { MenuItem, Popup } from '../../controls/popup.tsx'
import { IconPress, Press } from '../../controls/press.tsx'
import { type MapTiles, newId } from '../../host.ts'
import { useResource } from '../../resource.ts'
import { say, sayCount } from '../../words/say.ts'
import { changeView, startValues } from '../fields.ts'
import type { ViewProps } from './grid.tsx'
import { drawWorld, world } from './land.ts'
import {
  type Cluster,
  clusters,
  type Flat,
  fitted,
  flat,
  isOnePlace,
  type Look,
  moved,
  onEarth,
  type Pin,
  placeAt,
  type Size,
  tileAddress,
  tilesIn,
  worldSize,
  zoomed,
} from './mercator.ts'
import { useSeen } from './use-size.ts'

interface RecordPin extends Pin {
  readonly name: string
  readonly color: string | undefined
}
const atOnce = 100,
  /** With more than these on the screen, their names would cover each other. */
  mostNames = 40,
  step = 80
/** Pins of the records that have a point, and the records that have none. */
export function pinsOf(base: Base, table: Table, view: View, rows: readonly Row[], place: Field) {
  const colorOf = colorsIn(base, table, view),
    pins: RecordPin[] = [],
    without: Row[] = []
  for (const row of rows) {
    const point = pointOf(row.values[place.id])
    if (point === undefined) without.push(row)
    else pins.push({ id: row.id, name: nameOf(base, table, row.id), color: colorOf(row), ...flat(point) })
  }
  return { pins, without }
}

export function MapView(props: ViewProps): ReactNode {
  const { act, table, view, mayArrange } = props,
    mayBuild = useMayBuild(),
    place = table.fields[view.place ?? '']
  if (place !== undefined && canPlace(place)) return <Placed {...props} place={place} />
  const other = fieldsOf(table).find(canPlace)
  const add = () => {
    const id = `f_${newId()}`,
      field: RawEdit = { edit: 'addField', table: table.id, field: { id, name: 'Location', kind: 'location' } }
    act([...(other === undefined ? [field] : []), changeView(table, view, { place: other?.id ?? id })], 'Set up a map')
  }
  return (
    <div className="at-scroll at-map-empty">
      <p>{say('A map needs a location field that says where each record is.')}</p>
      {mayArrange && (other !== undefined || mayBuild) ? (
        <Press
          look="main"
          says={other === undefined ? say('Add a location field') : say('Use {name}', { name: other.name })}
          onPress={add}
        />
      ) : null}
    </div>
  )
}

/** Where a pointer went down, and what it does since then. */
interface Hold {
  readonly x: number
  readonly y: number
  readonly pin: string | undefined
  isMoving: boolean
}
function Placed({
  host,
  act,
  base,
  table,
  view,
  rows,
  mayEdit,
  open,
  place,
}: ViewProps & { readonly place: Field }): ReactNode {
  const [size, watch] = useSeen(),
    [kept, setLook] = useState<Look>(),
    [dragged, setDragged] = useState<Flat & { readonly id: string }>(),
    [listed, setListed] = useState<string>(),
    pointers = useRef(new Map<number, { readonly x: number; readonly y: number }>()),
    hold = useRef<Hold>(undefined),
    /** The press that ends moving something is not one on a button. */
    hasMoved = useRef(false),
    mayWrite = useMayWrite(),
    mayMove = mayEdit && mayWrite(table, place)
  const { pins, without } = pinsOf(base, table, view, rows, place),
    // Until somebody moves the map, it shows everything.
    look = kept ?? fitted(pins, size),
    whole = worldSize(look.zoom),
    mayAdd = mayMove && table.source === undefined,
    // Groups change at every half step, and not all the time while somebody zooms.
    found = clusters(pins, Math.floor(look.zoom * 2) / 2)
  const isIn = ({ x, y }: Flat) =>
    Math.abs(x - look.x) * whole < size.width / 2 + 40 && Math.abs(y - look.y) * whole < size.height / 2 + 40
  const seen = found.filter(isIn),
    hasNames = seen.length <= mostNames

  const wheel: RefCallback<HTMLElement> = (box) => {
    if (box === null) return undefined
    const turn = (event: WheelEvent) => {
      event.preventDefault()
      const { left, top, width, height } = box.getBoundingClientRect(),
        // A trackpad that pinches says so with ctrl, and in smaller steps.
        by = (event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY) * (event.ctrlKey ? 0.01 : 0.002)
      setLook((now) =>
        zoomed(
          now ?? look,
          (now ?? look).zoom - by,
          event.clientX - left - width / 2,
          event.clientY - top - height / 2,
        ),
      )
    }
    // React listens without a way to keep the page from scrolling.
    box.addEventListener('wheel', turn, { passive: false })
    return () => box.removeEventListener('wheel', turn)
  }
  const write = (record: string, to: Flat) => {
    const before = placeOf(table.records[record]?.values[place.id])
    act(
      [
        {
          edit: 'setValues',
          table: table.id,
          records: [{ id: record, values: { [place.id]: placeText({ ...before, point: onEarth(to) }) } }],
        },
      ],
      'Move a pin',
    )
  }
  const add = (at: MapPoint) => {
    const id = `r_${newId()}`,
      values = { ...startValues(table, view, base, mayWrite), [place.id]: placeText({ address: '', point: at }) }
    setLook(look)
    if (act([{ edit: 'addRecords', table: table.id, records: [{ id, values }] }], 'Add a record')) open(id)
  }
  /** Where the pointer is, in pixels from the middle of the map. */
  const spotOf = (event: PointerEvent<HTMLElement>) => {
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect()
    return { right: event.clientX - left - width / 2, down: event.clientY - top - height / 2 }
  }
  const down = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || !(event.target instanceof Element) || event.target.closest('[data-apart]') !== null)
      return
    const pin = event.target.closest('[data-pin]')?.getAttribute('data-pin') ?? undefined
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    hasMoved.current = false
    // A press beside an open list only closes it.
    if (
      listed !== undefined ||
      pointers.current.size > 1 ||
      (event.target.closest('button') !== null && pin === undefined)
    ) {
      hold.current = undefined
      setDragged(undefined)
    } else hold.current = { x: event.clientX, y: event.clientY, pin: mayMove ? pin : undefined, isMoving: false }
  }
  const move = (event: PointerEvent<HTMLElement>) => {
    const before = pointers.current.get(event.pointerId),
      others = [...pointers.current].filter(([id]) => id !== event.pointerId),
      now = { x: event.clientX, y: event.clientY },
      [, other] = others[0] ?? []
    if (before === undefined) return
    if (other !== undefined) {
      pointers.current.set(event.pointerId, now)
      const { left, top, width, height } = event.currentTarget.getBoundingClientRect(),
        gap = (one: typeof now) => Math.max(1, Math.hypot(one.x - other.x, one.y - other.y)),
        by = Math.log2(gap(now) / gap(before))
      const middle = { right: (now.x + other.x) / 2 - left - width / 2, down: (now.y + other.y) / 2 - top - height / 2 }
      setLook((was) =>
        moved(
          zoomed(was ?? look, (was ?? look).zoom + by, middle.right, middle.down),
          (before.x - now.x) / 2,
          (before.y - now.y) / 2,
        ),
      )
      return
    }
    const held = hold.current
    if (held === undefined) return
    if (!held.isMoving) {
      if (Math.hypot(now.x - held.x, now.y - held.y) < 5) return
      held.isMoving = true
      // Only now, because a button that lost its pointer would not be pressed.
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    pointers.current.set(event.pointerId, now)
    if (held.pin === undefined) setLook((was) => moved(was ?? look, before.x - now.x, before.y - now.y))
    else {
      const { right, down } = spotOf(event)
      setLook(look)
      setDragged({ id: held.pin, ...placeAt(look, right, down) })
    }
  }
  const up = (event: PointerEvent<HTMLElement>, isOver: boolean) => {
    const held = hold.current,
      isOnMap = event.target instanceof Element && event.target.closest('button, [data-apart]') === null
    pointers.current.delete(event.pointerId)
    hold.current = undefined
    hasMoved.current = held?.isMoving === true
    if (held === undefined || isOver) return setDragged(undefined)
    const { right, down } = spotOf(event),
      spot = placeAt(look, right, down)
    if (held.isMoving) {
      if (held.pin !== undefined) write(held.pin, spot)
      setDragged(undefined)
    } else if (mayAdd && isOnMap) add(onEarth(spot))
  }
  const pressKey = (event: KeyboardEvent<HTMLElement>) => {
    if (event.ctrlKey || event.metaKey || !(event.target instanceof HTMLElement)) return
    const ways: Readonly<Record<string, readonly [number, number]>> = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
      },
      way = ways[event.key],
      pin = pins.find(({ id }) => id === (event.target as HTMLElement).dataset['pin'])
    if (way !== undefined && event.altKey && pin !== undefined && mayMove) {
      setLook(look)
      write(pin.id, { x: pin.x + (way[0] * 10) / whole, y: pin.y + (way[1] * 10) / whole })
    } else if (event.altKey) return
    else if (way !== undefined) setLook(moved(look, way[0] * step, way[1] * step))
    else if (event.key === '+' || event.key === '=') setLook(zoomed(look, look.zoom + 1))
    else if (event.key === '-') setLook(zoomed(look, look.zoom - 1))
    else if (event.key === 'Home') setLook(undefined)
    else return
    event.preventDefault()
  }
  // The pins move along with one layer, so that moving the map does not touch each of them. The layer starts nearby,
  // as a browser is not exact with places that are millions of pixels away.
  const origin = {
    x: Math.round((look.x * whole) / 4_096) * 4_096,
    y: Math.round((look.y * whole) / 4_096) * 4_096,
  }
  const styleOf = ({ x, y }: Flat) => ({ left: x * whole - origin.x, top: y * whole - origin.y })
  return (
    <div className="at-map">
      <section
        ref={(box) => {
          const ends = [watch(box), wheel(box)]
          return () => {
            for (const end of ends) if (typeof end === 'function') end()
          }
        }}
        className="at-map-sheet"
        aria-label={sayCount(pins.length, 'Map with {count} record', 'Map with {count} records')}
        aria-description={say('The arrow keys move it, plus and minus zoom, and Home shows everything')}
        tabIndex={0}
        data-moving={dragged !== undefined}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={(event) => up(event, false)}
        onPointerCancel={(event) => up(event, true)}
        onClickCapture={(event) => {
          if (hasMoved.current && event.detail > 0) event.stopPropagation()
          hasMoved.current = false
        }}
        onKeyDown={pressKey}
      >
        {host.maps === undefined ? (
          <Land look={look} size={size} />
        ) : (
          <Tiles maps={host.maps} look={look} size={size} />
        )}
        <div
          className="at-map-pins"
          style={{
            transform: `translate(${size.width / 2 + origin.x - look.x * whole}px, ${size.height / 2 + origin.y - look.y * whole}px)`,
          }}
        >
          {seen.map((cluster) => {
            const [first] = cluster.pins
            if (first === undefined) return null
            const isAlone = cluster.pins.length === 1,
              at = dragged?.id === first.id && isAlone ? dragged : cluster,
              color = cluster.pins.every((pin) => pin.color === first.color) ? first.color : undefined
            return (
              <span key={first.id} className="at-pin" style={styleOf(at)}>
                {isAlone ? (
                  <button
                    type="button"
                    className="at-pin-press"
                    data-pin={first.id}
                    data-color={color}
                    title={first.name}
                    aria-label={first.name}
                    aria-description={mayMove ? say('Alt with the arrow keys moves this pin') : undefined}
                    onClick={() => open(first.id)}
                  />
                ) : (
                  <button
                    type="button"
                    className="at-pin-press at-pin-group"
                    data-color={color}
                    aria-label={sayCount(cluster.pins.length, '{count} record here', '{count} records close together')}
                    onClick={() => (isOnePlace(cluster) ? setListed(first.id) : setLook(closer(look, cluster, size)))}
                  >
                    {cluster.pins.length > 999 ? '999+' : cluster.pins.length}
                  </button>
                )}
                {isAlone && hasNames ? <span className="at-pin-name">{first.name}</span> : null}
                {listed === first.id ? (
                  <Popup says={say('Records at this place')} close={() => setListed(undefined)}>
                    <Records rows={cluster.pins} open={open} />
                  </Popup>
                ) : null}
              </span>
            )
          })}
        </div>
        <div className="at-map-tools" data-apart="">
          <IconPress icon="plus" says={say('Zoom in')} onPress={() => setLook(zoomed(look, look.zoom + 1))} />
          <IconPress icon="minus" says={say('Zoom out')} onPress={() => setLook(zoomed(look, look.zoom - 1))} />
          <Press says={say('Show all')} onPress={() => setLook(undefined)} />
          {mayAdd ? <Press icon="pin" says={say('Add in the middle')} onPress={() => add(onEarth(look))} /> : null}
        </div>
      </section>
      {without.length === 0 ? null : (
        <details className="at-map-without">
          <summary>
            {sayCount(without.length, '{count} record without a point', '{count} records without a point')}
          </summary>
          <Records rows={without.map(({ id }) => ({ id, name: nameOf(base, table, id) }))} open={open} />
        </details>
      )}
    </div>
  )
}
/** A look at a group that takes it apart, however close its pins are. */
function closer(look: Look, cluster: Cluster<Pin>, size: Size): Look {
  const next = fitted(cluster.pins, size)
  return next.zoom > look.zoom + 0.5 ? next : zoomed({ ...next, zoom: look.zoom }, look.zoom + 2)
}
function Records({
  rows,
  open,
}: {
  readonly rows: readonly { readonly id: string; readonly name: string }[]
  readonly open: (record: string) => void
}): ReactNode {
  const [count, setCount] = useState(atOnce)
  return (
    <div className="at-menu at-map-records">
      {rows.slice(0, count).map(({ id, name }) => (
        <MenuItem key={id} says={name} onPress={() => open(id)} />
      ))}
      {rows.length <= count ? null : (
        <Press
          says={say('Show more ({count})', { count: rows.length - count })}
          onPress={() => setCount(count + atOnce)}
        />
      )}
    </div>
  )
}
interface Shown {
  readonly look: Look
  readonly size: Size
}
/** Land and borders, drawn here. */
function Land({ look, size }: Shown): ReactNode {
  const { value, error } = useResource(world)
  return (
    <>
      <canvas
        ref={(canvas) => {
          if (canvas !== null && value !== undefined) drawWorld(canvas, value, look, size)
        }}
        className="at-map-land"
      />
      <span className="at-map-credit">
        {error === undefined ? say('Natural Earth') : say('The outlines of the land did not load')}
      </span>
    </>
  )
}
/** Pictures of the map from the server that whoever runs this has chosen. */
function Tiles({ maps, look, size }: Shown & { readonly maps: MapTiles }): ReactNode {
  return (
    <>
      <div className="at-map-tiles" aria-hidden="true">
        {tilesIn(look, size).map((tile) => (
          <img
            key={tile.key}
            src={tileAddress(maps.tiles, tile)}
            alt=""
            draggable={false}
            // Such servers want to know which site asks. They get its address and nothing of the page.
            referrerPolicy="origin"
            style={{
              width: tile.size,
              height: tile.size,
              transform: `translate(${size.width / 2 - look.x * worldSize(look.zoom) + tile.x * tile.size}px, ${size.height / 2 - look.y * worldSize(look.zoom) + tile.y * tile.size}px)`,
            }}
          />
        ))}
      </div>
      {maps.credit === undefined ? null : <span className="at-map-credit">{maps.credit}</span>}
    </>
  )
}
