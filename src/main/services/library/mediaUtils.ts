import { mediaFormat } from "../../../utils/mediaFormats";
export const isMediaFile = (fileName: string) => !!mediaFormat(fileName);
