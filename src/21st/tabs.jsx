// 21st.dev/@shadcn/components/tabs, new-york-v4, see LICENSE.shadcn.
import React from 'react'
import * as Primitive from '@radix-ui/react-tabs'
export function Tabs({ orientation = 'horizontal', ...props }) {
  return <Primitive.Root data-slot="tabs" data-orientation={orientation} orientation={orientation} {...props} />
}
export function TabsList({ variant = 'line', ...props }) {
  return <Primitive.List data-slot="tabs-list" data-variant={variant} {...props} />
}
export function TabsTrigger(props) { return <Primitive.Trigger data-slot="tabs-trigger" {...props} /> }
export function TabsContent(props) { return <Primitive.Content data-slot="tabs-content" {...props} /> }
