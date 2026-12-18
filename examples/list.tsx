function OrderRow(props: { onSelect: () => void }) {
  return <button onClick={props.onSelect}>Select order</button>;
}

export function List({ select }: { select: (id: number) => void }) {
  return <OrderRow onSelect={() => select(42)} />;
}
