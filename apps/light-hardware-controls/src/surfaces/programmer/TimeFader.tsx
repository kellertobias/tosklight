import { useState } from "react";
import { TouchFader } from "../../components/TouchFader";
import type { SendControl } from "../../controller/types";

interface TimeFaderProps {
  label: string;
  path: string;
  maximum: number;
  send: SendControl;
  feedback?: number;
}

export function TimeFader({
  label,
  path,
  maximum,
  send,
  feedback,
}: TimeFaderProps) {
  // A simulator can be used without a feedback subscription. Keep the
  // physical thumb movable until the first desk value takes over.
  const [local, setLocal] = useState<number>();
  const position = feedback ?? local;
  const value = position ?? 0;
  return (
    <TouchFader
      className="time-fader"
      label={label}
      value={value}
      display={
        position === undefined ? "—" : `${(value * maximum).toFixed(1)}s`
      }
      onChange={(next) => {
        if (feedback === undefined) setLocal(next);
        send(path, [next]);
      }}
    />
  );
}
