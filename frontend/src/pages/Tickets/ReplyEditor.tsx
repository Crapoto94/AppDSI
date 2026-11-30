import React from 'react';
import ReactQuill from 'react-quill-new';

// Éditeur riche utilisé partout dans le ticket : zone de réponse, édition d'un
// commentaire et modale de résolution. Une seule barre d'outils pour éviter les
// écarts de formatage entre les messages publiés.
const REPLY_QUILL_MODULES = {
  toolbar: [['bold', 'italic', 'underline'], [{ list: 'ordered' }, { list: 'bullet' }], ['link'], ['clean']],
};

interface Props {
  value: string;
  onChange: (html: string) => void;
  placeholder: string;
  // Active une poignée de redimensionnement vertical (zone de réponse et modale).
  resizable?: boolean;
}

export default function ReplyEditor({ value, onChange, placeholder, resizable = false }: Props) {
  return (
    <div
      className={resizable ? 'reply-editor-resizable' : undefined}
      style={resizable ? { height: 150 } : undefined}
    >
      <ReactQuill
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        modules={REPLY_QUILL_MODULES}
        style={resizable
          ? { fontFamily: 'inherit', fontSize: 13, height: '100%', display: 'flex', flexDirection: 'column' }
          : { fontFamily: 'inherit', fontSize: 13 }}
      />
    </div>
  );
}
