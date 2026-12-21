import { io } from "socket.io-client";

export const createSocket = (token) => io(import.meta.env.VITE_SERVER_URL || "http://localhost:5000", {
  auth: { token },
  transports: ["websocket", "polling"]
});
