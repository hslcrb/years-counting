// Adapted from shadcn/ui (new-york-v4). See LICENSE.shadcn and docs/21ST-SHADCN.md.
import React from 'react'
import * as ScrollAreaPrimitive from '@radix-ui/react-scroll-area'
import * as SliderPrimitive from '@radix-ui/react-slider'
import { Slot } from '@radix-ui/react-slot'

export function Button({ variant = 'default', size = 'default', asChild = false, ...props }) {
  const Comp = asChild ? Slot : 'button'
  return <Comp data-slot="button" data-variant={variant} data-size={size} {...props} />
}

export function Badge({ variant = 'default', asChild = false, ...props }) {
  const Comp = asChild ? Slot : 'span'
  return <Comp data-slot="badge" data-variant={variant} {...props} />
}

export function Card(props) {
  return <div data-slot="card" {...props} />
}

export function CardContent(props) {
  return <div data-slot="card-content" {...props} />
}

export function ItemGroup(props) {
  return <div role="list" data-slot="item-group" {...props} />
}

export function Item({ variant = 'default', size = 'default', asChild = false, ...props }) {
  const Comp = asChild ? Slot : 'div'
  return <Comp data-slot="item" data-variant={variant} data-size={size} {...props} />
}

export function ItemMedia({ variant = 'default', ...props }) {
  return <div data-slot="item-media" data-variant={variant} {...props} />
}

export function ItemContent(props) {
  return <div data-slot="item-content" {...props} />
}

export function ItemTitle(props) {
  return <div data-slot="item-title" {...props} />
}

export function ItemDescription(props) {
  return <p data-slot="item-description" {...props} />
}

export function Input(props) {
  return <input data-slot="input" {...props} />
}

export function InputGroup(props) {
  return <div data-slot="input-group" role="group" {...props} />
}

export function InputGroupInput(props) {
  return <Input data-slot="input-group-control" {...props} />
}

export function InputGroupAddon({ align = 'inline-start', ...props }) {
  return (
    <div
      role="group"
      data-slot="input-group-addon"
      data-align={align}
      onClick={event => {
        if (event.target.closest('button')) return
        event.currentTarget.parentElement?.querySelector('input')?.focus()
      }}
      {...props}
    />
  )
}

export function Slider({
  defaultValue,
  value,
  min = 0,
  max = 100,
  'aria-label': label,
  'aria-labelledby': labelledBy,
  'aria-valuetext': valueText,
  ...props
}) {
  const values = React.useMemo(() => {
    if (Array.isArray(value)) return value
    if (Array.isArray(defaultValue)) return defaultValue
    return [min, max]
  }, [value, defaultValue, min, max])

  // Radix assigns role="slider" to each thumb. Keep its own labels for ranges.
  const single = values.length === 1
  const labels = { 'aria-label': label, 'aria-labelledby': labelledBy, 'aria-valuetext': valueText }

  return (
    <SliderPrimitive.Root
      data-slot="slider"
      defaultValue={defaultValue}
      value={value}
      min={min}
      max={max}
      {...(!single && labels)}
      {...props}
    >
      <SliderPrimitive.Track data-slot="slider-track">
        <SliderPrimitive.Range data-slot="slider-range" />
      </SliderPrimitive.Track>
      {values.map((_, index) => (
        <SliderPrimitive.Thumb key={index} data-slot="slider-thumb" {...(single && labels)} />
      ))}
    </SliderPrimitive.Root>
  )
}

export function ScrollArea({ children, viewportProps, ...props }) {
  return (
    <ScrollAreaPrimitive.Root data-slot="scroll-area" {...props}>
      <ScrollAreaPrimitive.Viewport data-slot="scroll-area-viewport" {...viewportProps}>
        {children}
      </ScrollAreaPrimitive.Viewport>
      <ScrollAreaPrimitive.ScrollAreaScrollbar
        data-slot="scroll-area-scrollbar"
        orientation="vertical"
      >
        <ScrollAreaPrimitive.ScrollAreaThumb data-slot="scroll-area-thumb" />
      </ScrollAreaPrimitive.ScrollAreaScrollbar>
      <ScrollAreaPrimitive.Corner />
    </ScrollAreaPrimitive.Root>
  )
}
