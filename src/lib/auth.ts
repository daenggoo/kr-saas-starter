import { betterAuth } from "better-auth";
import { pool } from "./db";

export const auth = betterAuth({
  database: pool,
  socialProviders: {
    kakao: {
      clientId: process.env.KAKAO_CLIENT_ID as string,
      clientSecret: process.env.KAKAO_CLIENT_SECRET as string,
      // account_email needs a Kakao biz app (KOE205 otherwise). A biz app can add "account_email" here.
      disableDefaultScope: true,
      scope: ["profile_nickname", "profile_image"],
      // Better Auth requires an email. Use a reserved .invalid address when Kakao gives none.
      mapProfileToUser: (profile) => ({
        email: profile.kakao_account?.email ?? `kakao-${profile.id}@kakao.invalid`,
      }),
    },
  },
});
