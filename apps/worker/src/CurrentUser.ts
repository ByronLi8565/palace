import { Context } from "effect"

export class CurrentUser extends Context.Service<CurrentUser, { readonly email: string }>()("palace/CurrentUser") {}
