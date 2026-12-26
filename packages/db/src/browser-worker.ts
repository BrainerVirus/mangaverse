// Worker-only browser entry: the serial queue and full procedure map stay in the Worker
// bundle so the main thread does not download every repository on Chrome/Firefox startup.
export { createSerialQueue, stayInQueue, type OffQueue } from './host/serial-queue.js';
export {
  BACKGROUND_PROCEDURES,
  PROCEDURES,
  PROCEDURE_INPUTS,
  type ProcedureSpec,
} from './host/procedures.js';
