import { notImplemented } from "../errors";

export function accept(_root: string, _id: string): void {
  throw notImplemented("review.accept");
}

export function reject(_root: string, _id: string): void {
  throw notImplemented("review.reject");
}
