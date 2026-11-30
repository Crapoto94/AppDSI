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
}

export default function ReplyEditor({ value, onChange, placeholder }: Props) {
  return (
    <ReactQuill
      value={value}
      onChange={onChange}
      placeholder={placeholder}
      modules={REPLY_QUILL_MODULES}
      style={{ fontFamily: 'inherit', fontSize: 13 }}
    />
  );
}
