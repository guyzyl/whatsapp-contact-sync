import session from "express-session";
import { Auth } from "googleapis";

import { SimpleContact } from "./src/interfaces";

declare module "express-session" {
  export interface SessionData {
    whatsappContacts: Array<SimpleContact>;
    googleTokens: Auth.Credentials;
  }
}
