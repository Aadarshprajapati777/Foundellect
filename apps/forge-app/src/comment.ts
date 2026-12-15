import { z } from "zod";

export const commentId = z.string().regex(/^[1-9]\d{0,29}$/);

// Only confirm the single plain-text paragraph shown in the approval preview.
export function confirmedComment(value:unknown,id:string,actor:string,text:string) {
  return z.object({
    id:z.literal(id),
    author:z.object({accountId:z.literal(actor)}),
    body:z.object({
      type:z.literal("doc"),version:z.literal(1),
      content:z.tuple([z.object({
        type:z.literal("paragraph"),
        content:z.tuple([z.object({type:z.literal("text"),text:z.literal(text)})])
      })])
    })
  }).safeParse(value).success;
}
