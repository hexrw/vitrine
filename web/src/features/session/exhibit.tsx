import type { Item } from '@shared/types';
import { DiagramExhibit } from './exhibits/diagram-exhibit';
import { HtmlExhibit } from './exhibits/html-exhibit';
import { ImageExhibit } from './exhibits/image-exhibit';
import { FileExhibit, LinkExhibit, NoteExhibit, PdfExhibit } from './exhibits/row-exhibits';
import { TextExhibit } from './exhibits/text-exhibit';
import { VideoExhibit } from './exhibits/video-exhibit';

/** One item, shown the way its kind is best looked at. */
export function Exhibit({ item, hidden }: { item: Item; hidden: boolean }) {
  switch (item.kind) {
    case 'video':
      return <VideoExhibit item={item} hidden={hidden} />;
    case 'image':
      return <ImageExhibit item={item} hidden={hidden} />;
    case 'diagram':
      return <DiagramExhibit item={item} hidden={hidden} />;
    case 'text':
      return <TextExhibit item={item} hidden={hidden} />;
    case 'html':
      return <HtmlExhibit item={item} hidden={hidden} />;
    case 'pdf':
      return <PdfExhibit item={item} hidden={hidden} />;
    case 'link':
      return <LinkExhibit item={item} hidden={hidden} />;
    case 'note':
      return <NoteExhibit item={item} hidden={hidden} />;
    default:
      return <FileExhibit item={item} hidden={hidden} />;
  }
}
